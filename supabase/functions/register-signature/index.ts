import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import {
  adminClient,
  appUrl,
  corsHeaders,
  ensureSecureLink,
  generateContractPdfBytes,
  jsonResponse,
  queueOrSendWhatsapp,
  requireAuthenticatedUser,
  uploadContractPdf,
} from '../_shared/index.ts'

async function refreshPdf(contractId: string) {
  const { data: contract, error } = await adminClient
    .from('contracts')
    .select('*, reservations(*)')
    .eq('id', contractId)
    .single()
  if (error || !contract) throw new Error('Contrato indisponível.')
  const { data: signatures, error: readError } = await adminClient
    .from('signatures')
    .select('*')
    .eq('contract_id', contractId)
    .order('signed_at')
  if (readError || !signatures?.length) throw new Error('Assinaturas indisponíveis.')

  const final = signatures.some((row) => row.signer_role === 'admin')
  const stage = final ? 'assinado' : 'locatario'
  // Um processamento atrasado da primeira assinatura não sobrescreve o PDF final.
  if (contract.final_file_path && contract.final_file_path.endsWith('-' + stage + '.pdf')) {
    return { pdfReady: true }
  }
  const pdf = await generateContractPdfBytes({ contract, reservation: contract.reservations, signatures })
  const { filePath } = await uploadContractPdf(
    contract.id,
    contract.version,
    pdf,
    stage,
    contract.document_hash,
  )
  let update = adminClient
    .from('contracts')
    .update({ final_file_path: filePath, updated_at: new Date().toISOString() })
    .eq('id', contract.id)
    .eq('status', final ? 'assinado' : 'liberado_assinatura')
  update = contract.final_file_path
    ? update.eq('final_file_path', contract.final_file_path)
    : update.is('final_file_path', null)
  const { data: published, error: writeError } = await update.select('id').maybeSingle()
  if (writeError) throw writeError
  if (final && published) {
    try {
      const link = await ensureSecureLink({
        reservationId: contract.reservation_id,
        type: 'contract_view',
        expiresAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      })
      await queueOrSendWhatsapp({
        reservationId: contract.reservation_id,
        phone: contract.reservations.customer_phone,
        templateName: 'contract_signed',
        messageBody: 'Seu contrato foi assinado. Consulte a sua via em ' + appUrl + '/contrato/' + link.token,
      })
    } catch {
      return { pdfReady: true, warning: 'PDF disponível. Confira o envio do WhatsApp no painel.' }
    }
  }
  return { pdfReady: true }
}

// Somente mensagens conhecidas do fluxo podem ser exibidas ao usuário.
const publicReasons = new Set<string>([
  "Link de assinatura inválido ou expirado. Solicite o link atual ao espaço.",
  "O contrato foi atualizado. Abra o link da versão atual.",
  "Este contrato não está disponível para uma nova assinatura.",
  "A reserva precisa estar ativa, com o pagamento confirmado.",
  "Envie frente e verso como fotos JPEG de até 768 KiB após a conversão.",
  "Imagem JPEG inválida.",
  "Leia o aviso de privacidade atual antes do envio.",
  "O locatário deve ter 18 anos completos.",
  "Envie uma foto diferente para cada lado do documento.",
  "Sua conta não está autorizada a conferir documentos.",
  "Nenhuma conferência disponível para este contrato.",
  "Este envio mudou ou expirou. Atualize a lista.",
  "Cadastro ou contrato divergente. Recuse este envio e peça nova conferência.",
  "A assinatura precisa ser registrada pelo fluxo de assinatura verificada.",
  "Contrato não encontrado.",
  "Credenciais de assinatura inválidas.",
  "Contrato encerrado.",
  "A assinatura depende da conferência do documento de um locatário maior de idade.",
  "Confirme a leitura do contrato atual.",
  "Desenhe sua assinatura no quadro.",
  "O locatário precisa assinar primeiro.",
  "Nome do locador obrigatório."
])

function signatureFailure(problem: unknown, phase: string, role: string, upstream?: number) {
  const info = (problem ?? {}) as { code?: unknown; message?: unknown }
  const code = typeof info.code === 'string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(info.code)
    ? info.code : 'SEM_CODIGO'
  const ref = crypto.randomUUID().slice(0, 8)
  const known = typeof info.message === 'string' && publicReasons.has(info.message)
  const forbidden = code === '42501' || upstream === 403
  let status = forbidden ? 403 : known ? 400 : 502
  let message = 'Não foi possível confirmar a assinatura. Confira o contrato no painel antes de tentar novamente.'
  if (known) message = String(info.message)
  else if (forbidden) message = 'Acesso à assinatura negado. Confira a autorização da conta.'
  else if (code === 'PGRST202' || code === '42883') message = 'Função de assinatura indisponível. Confira a versão da função SQL e o cache da API.'
  else if (code === '23505') {
    status = 409
    message = 'Registro duplicado. Atualize o contrato e confira as assinaturas.'
  } else if (code === '22P02') {
    status = 400
    message = 'Identificador ou valor inválido. Abra o contrato atualizado.'
  }
  // Não gravar token, dados pessoais, assinatura ou o conteúdo bruto do erro.
  console.error('register-signature', JSON.stringify({ ref, phase, role, code, upstream, status }))
  return jsonResponse({ error: message + ' [' + phase + '/' + code + '/' + ref + ']', code, ref }, status)
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405)
  let phase = 'entrada'
  let role = 'indefinido'
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body.contractId !== 'string')
      return jsonResponse({ error: 'Atualize a página e abra o contrato novamente.' }, 400)
    const isAdmin = body.signer_role === 'admin'
    if (
      (isAdmin && body.token != null) ||
      (!isAdmin && (body.signer_role !== 'client' || typeof body.token !== 'string' || !body.token))
    ) {
      return jsonResponse({ error: 'Use o link de assinatura do locatário ou a sessão do locador.' }, 403)
    }
    role = isAdmin ? 'admin' : 'client'
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.contractId))
      return jsonResponse({ error: 'Identificador de contrato inválido. Reabra o contrato.' }, 400)
    if (isAdmin && (typeof body.signer_name !== 'string' || !body.signer_name.trim()))
      return jsonResponse({ error: 'Nome do locador obrigatório.' }, 400)
    phase = 'acesso'
    let adminId: string | null = null
    if (isAdmin) {
      const auth = await requireAuthenticatedUser(req)
      if (auth.error || !auth.user) return auth.error ?? jsonResponse({ error: 'Sessão inválida.' }, 401)
      adminId = auth.user.id
    } else if (!body.document_hash || !body.notice_version || !body.signature_data_url) {
      return jsonResponse({ error: 'Confirme o contrato e desenhe sua assinatura.' }, 400)
    }
    if (typeof body.signature_data_url !== 'string' && body.signature_data_url != null) {
      return jsonResponse({ error: 'Formato da assinatura inválido.' }, 400)
    }
    if ((body.signature_data_url?.length ?? 0) > 750000)
      return jsonResponse({ error: 'A assinatura excede o tamanho permitido.' }, 413)
    phase = 'rpc'
    const { data: signature, error, status: upstream } = await adminClient.rpc('record_checked_signature', {
      p_contract_id: body.contractId,
      p_token: isAdmin ? null : body.token,
      p_hash: body.document_hash ?? null,
      p_notice_version: body.notice_version ?? null,
      p_admin_id: adminId,
      p_name: isAdmin ? body.signer_name : null,
      p_document: isAdmin ? (body.signer_document ?? null) : null,
      p_image: body.signature_data_url ?? null,
      p_ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      p_agent: req.headers.get('user-agent'),
    })
    if (error || !signature?.id || signature.contract_id !== body.contractId.toLowerCase() || signature.signer_role !== role)
      return signatureFailure(error, phase, role, upstream)
    try {
      return jsonResponse({ signature, ...(await refreshPdf(body.contractId)) })
    } catch {
      return jsonResponse({
        signature,
        warning: 'Assinatura registrada. O PDF pode ser atualizado pelo locador no painel.',
      })
    }
  } catch (problem) {
    return signatureFailure(problem, phase, role)
  }
})

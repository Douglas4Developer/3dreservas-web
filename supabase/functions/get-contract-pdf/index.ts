import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import {
  adminClient,
  corsHeaders,
  jsonResponse,
  requireAuthenticatedUser,
  supabaseUrl,
} from '../_shared/index.ts'

function storedPath(reference: string, contractId: string) {
  // Contratos anteriores guardavam a URL do bucket. Os novos guardam a chave do objeto.
  let key = reference
  if (/^https?:\/\//i.test(reference)) {
    const url = new URL(reference)
    const prefix = '/storage/v1/object/public/contracts/'
    if (url.origin !== new URL(supabaseUrl).origin || !url.pathname.startsWith(prefix)) return null
    key = decodeURIComponent(url.pathname.slice(prefix.length))
  }
  const [folder, file, extra] = key.split('/')
  return folder === contractId && extra === undefined && /^[\w.-]+\.pdf$/i.test(file ?? '') ? key : null
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405)
  try {
    const { contractId, token } = await req.json()
    if (typeof contractId !== 'string' || (token != null && typeof token !== 'string')) {
      return jsonResponse({ error: 'Pedido de PDF inválido.' }, 400)
    }
    let adminId: string | null = null
    if (token == null) {
      const auth = await requireAuthenticatedUser(req)
      if (auth.error || !auth.user) return auth.error ?? jsonResponse({ error: 'Sessão inválida.' }, 401)
      adminId = auth.user.id
    }
    const { data: reference, error } = await adminClient.rpc('resolve_contract_pdf', {
      p_contract_id: contractId,
      p_token: token ?? null,
      p_admin_id: adminId,
    })
    if (error) return jsonResponse({ error: 'Sem acesso a este PDF. Abra o link atual da reserva.' }, 403)
    const key = typeof reference === 'string' && storedPath(reference, contractId)
    if (!key)
      return jsonResponse(
        { error: 'PDF indisponível. Você pode imprimir a versão exibida no contrato.' },
        404,
      )
    const { data, error: fileError } = await adminClient.storage
      .from('contracts')
      .createSignedUrl(key, 90, { download: 'Contrato-3DEventos.pdf' })
    if (fileError || !data?.signedUrl) return jsonResponse({ error: 'O PDF ainda não está disponível.' }, 404)
    return new Response(JSON.stringify({ url: data.signedUrl }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  } catch {
    return jsonResponse({ error: 'Não foi possível obter o PDF.' }, 400)
  }
})

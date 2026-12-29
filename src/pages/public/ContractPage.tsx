import { ContractPdfButton } from '../../components/contracts/ContractPdfButton'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ClientSigning } from '../../components/contracts/ClientSigning'
import { isSupabaseConfigured } from '../../lib/supabase'
import { useParams } from 'react-router-dom'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { buildContractPreviewHtml } from '../../lib/contract-renderer'
import { formatCurrency, formatDateRange, formatDateTime } from '../../lib/format'
import { fetchReservationLookupByToken } from '../../services/reservations.service'
import { defaultLessorSignature } from '../../services/signatures.service'
import type { ReservationLookup } from '../../types/database'

export default function ContractPage() {
  const { token = '' } = useParams()
  return <ContractView key={token} token={token} />
}

function ContractView({ token }: { token: string }) {
  const [lookup, setLookup] = useState<ReservationLookup | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const loadLookup = useCallback(async () => {
    const data = await fetchReservationLookupByToken(token)
    if (!data) throw new Error('Contrato não encontrado ou link expirado.')
    return data
  }, [token])

  useEffect(() => {
    let active = true
    loadLookup().then((data) => { if (active) setLookup(data) })
      .catch((e) => { if (active) setError(e.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadLookup])

  const clientSignature = useMemo(
    () => lookup?.signatures.find((item) => item.signer_role === 'client') ?? null,
    [lookup],
  )

  const contractPreviewHtml = useMemo(() => (lookup ? buildContractPreviewHtml(lookup) : ''), [lookup])

  if (loading) {
    return (
      <section className="section-block">
        <div className="container card">Carregando contrato...</div>
      </section>
    )
  }

  if (error || !lookup) {
    return (
      <section className="section-block">
        <div className="container card alert alert-error">{error ?? 'Contrato não encontrado.'}</div>
      </section>
    )
  }

  return (
    <section className="section-block">
      <div className="container page-grid page-grid--public">
        <article className="card details-card">
          <div className="line-card contract-page-summary">
            <div>
              <h1>Contrato da reserva</h1>
              {lookup.link_type === 'contract_sign' && !clientSignature && (
                <a href="#assinatura" className="button button-secondary">Ir para identificação e assinatura</a>
              )}
              <p>
                Período: {formatDateRange(lookup.reservation.event_date, lookup.reservation.end_date)} • Total atualizado:{' '}
                {formatCurrency(lookup.reservation.total_amount)}
              </p>
            </div>
            {lookup.contract ? <StatusBadge status={lookup.contract.status} /> : null}
          </div>

          {lookup.contract ? (
            <div className="contract-print-actions">
              <button className="button" type="button" onClick={() => window.print()}>
                Salvar/baixar PDF legível
              </button>
              {(lookup.contract.final_file_path || lookup.contract.file_path) ? (
                <ContractPdfButton contractId={lookup.contract.id} token={token} />
              ) : null}
            </div>
          ) : null}

          <div className="contract-preview">
            {lookup.contract ? (
              <div dangerouslySetInnerHTML={{ __html: contractPreviewHtml }} />
            ) : (
              <p>O conteúdo do contrato ainda está sendo preparado.</p>
            )}
          </div>

          {lookup.addendums.length > 0 ? (
            <div className="stack-list" style={{ marginTop: 24 }}>
              <h2>Histórico de aditivos</h2>
              {lookup.addendums.map((addendum) => (
                <div className="line-card" key={addendum.id}>
                  <div>
                    <strong>Aditivo #{addendum.addendum_number}</strong>
                    <p>{formatDateRange(lookup.reservation.event_date, addendum.new_end_date)}</p>
                  </div>
                  <span className="status-badge status-reservado">+{formatCurrency(addendum.extra_amount)}</span>
                </div>
              ))}
            </div>
          ) : null}
        </article>

        <aside id="assinatura" style={{ scrollMarginTop: 100 }} className="card details-card contract-page-aside">
          <h2>Assinaturas</h2>
          <div className="stack-list">
            {lookup.signatures.map((signature) => {
              const preview = signature.signer_role === 'admin'
                ? defaultLessorSignature.signature_data_url
                : typeof signature.evidence_json?.signature_data_url === 'string'
                  ? signature.evidence_json.signature_data_url
                  : null
              const displayName = signature.signer_role === 'admin' ? defaultLessorSignature.signer_name : signature.signer_name
              return (
                <div className="signature-card" key={signature.id}>
                  <div className="line-card">
                    <div>
                      <strong>{displayName}</strong>
                      <p>{formatDateTime(signature.signed_at)}</p>
                    </div>
                    <span className="status-badge status-assinado">{signature.signer_role === 'admin' ? 'Locador' : 'Cliente'}</span>
                  </div>
                  {preview ? <img className="signature-preview-image" src={preview} alt={`Assinatura de ${displayName}`} /> : null}
                </div>
              )
            })}
          </div>

          {clientSignature ? (
            <div className="alert alert-success">Assinatura do locatário já registrada.</div>
          ) : !isSupabaseConfigured ? <p>Demonstração. O envio de documentos exige o ambiente de reservas.</p>
            : lookup.link_type !== 'contract_sign' ? <p>Este link é somente para consulta. Para enviar os documentos, abra o link indicado como “Assinatura” ou “Assine” na mensagem do 3DEventos. Se não recebeu, solicite o link de assinatura.</p>
            : lookup.contract?.status !== 'liberado_assinatura' || lookup.reservation.status === 'cancelado' ? <p>A assinatura ainda não está liberada para esta reserva.</p>
            : !lookup.contract.signing_notice || !lookup.contract.document_hash ? <p>Solicite ao espaço a geração do contrato atualizado.</p>
            : <ClientSigning key={[token, lookup.contract.id, lookup.contract.document_hash].join('/')}
                token={token} contractId={lookup.contract.id} hash={lookup.contract.document_hash}
                customer={lookup.reservation.customer_name} notice={lookup.contract.signing_notice}
                onSigned={() => { void loadLookup().then(setLookup).catch(() => {}) }} />}
        </aside>
      </div>
    </section>
  )
}

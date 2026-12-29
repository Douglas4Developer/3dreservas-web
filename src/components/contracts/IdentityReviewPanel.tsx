import { useEffect, useRef, useState } from 'react'
import { formatDate, formatDateTime } from '../../lib/format'
import {
  listPendingReviews,
  readIdentity,
  reviewIdentity,
  type PendingReview,
  type ReviewDocument,
} from '../../services/contract-identity.service'

export function IdentityReviewPanel({ selected, onClose }: { selected: string | null; onClose: () => void }) {
  const [pending, setPending] = useState<PendingReview[]>([])
  const [detail, setDetail] = useState<ReviewDocument | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [loadedSides, setLoadedSides] = useState(0)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const request = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)

  async function refresh() {
    try {
      setPending(await listPendingReviews())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao consultar documentos.')
    }
  }
  async function open(id: string) {
    const seq = ++request.current
    setDetail(null)
    setOpened(id)
    setMessage('')
    setError('')
    setLoadedSides(0)
    setChecked(false)
    try {
      const data = await readIdentity(id)
      if (seq === request.current) {
        setDetail(data)
        heading.current?.scrollIntoView({ block: 'start' })
      }
    } catch (e) {
      if (seq === request.current) setError(e instanceof Error ? e.message : 'Falha ao consultar o envio.')
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    if (selected) void open(selected)
  }, [selected])

  function close() {
    request.current++
    setDetail(null)
    setOpened(null)
    setChecked(false)
    setLoadedSides(0)
    onClose()
  }
  async function decide(approve: boolean) {
    if (!opened || !detail || busy) return
    setBusy(true)
    setError('')
    try {
      await reviewIdentity(opened, detail.submission_id, approve)
      close()
      setMessage(
        approve
          ? 'Conferência aprovada. O locatário já pode assinar pelo mesmo link.'
          : 'Documento recusado. O locatário pode enviar novas fotos pelo mesmo link.',
      )
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar a conferência.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card form-card">
      <h3 ref={heading}>Conferência de documentos</h3>
      <div className="contract-action-row">
        <button
          className="button button-secondary"
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
        >
          Atualizar pendências
        </button>
        <span>{pending.length} aguardando conferência</span>
      </div>
      {pending.map((item) => (
        <button
          className="button button-secondary"
          key={item.contract_id}
          type="button"
          disabled={busy}
          onClick={() => void open(item.contract_id)}
        >
          {item.customer_name} · {formatDateTime(item.submitted_at)}
        </button>
      ))}
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="alert alert-success" role="status">
          {message}
        </p>
      )}
      {detail && (
        <div className="stack-list">
          <p>
            <strong>{detail.name}</strong>
            <br />
            Nascimento informado: {formatDate(detail.birth_date)}
            {detail.document && <> · Documento do cadastro: {detail.document}</>}
          </p>
          <p>Situação: {detail.state}</p>
          {detail.state === 'pendente' && (
            <>
              {(['front', 'back'] as const).map((side, i) => (
                <figure key={detail.submission_id + side} style={{ margin: 0 }}>
                  <figcaption>{side === 'front' ? 'Frente' : 'Verso'}</figcaption>
                  <img
                    src={'data:image/jpeg;base64,' + detail[side]}
                    alt={side === 'front' ? 'Frente do documento' : 'Verso do documento'}
                    style={{ width: '100%', maxWidth: 850, objectFit: 'contain' }}
                    onLoad={() => setLoadedSides((mask) => mask | (1 << i))}
                    onError={() => setError('Foto ilegível. Solicite um novo envio.')}
                  />
                </figure>
              ))}
              <label>
                <span>
                  <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                  Conferi os dois lados. O nome, o documento informado e a data de nascimento correspondem ao
                  locatário, que tem 18 anos completos.
                </span>
              </label>
              <div className="contract-action-row">
                <button
                  className="button"
                  type="button"
                  disabled={busy || !checked || loadedSides !== 3}
                  onClick={() => void decide(true)}
                >
                  Aprovar documento
                </button>
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(false)}
                >
                  Recusar e pedir reenvio
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {opened && (
        <button className="button button-secondary" type="button" disabled={busy} onClick={close}>
          Fechar conferência
        </button>
      )}
    </section>
  )
}

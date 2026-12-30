import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import './documents.css'

interface Entry {
  id: string
  name: string | null
  submission: string | null
  version: number
  notice: string | null
  state: string | null
  birth: string | null
  age: number | null
  reviewed: string | null
  reviewer: string | null
  available: boolean
  deadline: string | null
}
type Report = {
  items: Entry[]
  events: { at: string; actor: string | null; action: string; version: number; ref: string | null }[]
}
type Images = { front: string; back: string; deadline: string; contract: string }
const stamp = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })

export function TenantDocuments({ id, customer, close }: { id: string; customer: string; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  const [report, setReport] = useState<Report>()
  const [photos, setPhotos] = useState<Images>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)

  useEffect(() => {
    const element = modal.current!
    element.showModal()
    function hide() {
      if (document.hidden) {
        request.current++
        setBusy(false)
        setPhotos(undefined)
      }
    }
    document.addEventListener('visibilitychange', hide)
    return () => { request.current++; document.removeEventListener('visibilitychange', hide); element.close() }
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      if (!supabase) throw new Error('Conecte o Supabase para consultar documentos.')
      const result = await supabase.rpc('reservation_documents', { p_reservation_id: id })
      if (result.error) throw new Error(result.error.message)
      if (active) { setReport(result.data as Report); setError('') }
    }
    void load().catch(e => {
      if (active) { setPhotos(undefined); setReport(undefined); setError(e.message) }
    })
    return () => { active = false }
  }, [id, revision])

  useEffect(() => {
    if (!photos) return
    const timer = window.setTimeout(() => setPhotos(undefined),
      Math.max(0, Math.min(120000, Date.parse(photos.deadline) - Date.now())))
    return () => window.clearTimeout(timer)
  }, [photos])

  async function open(item: Entry) {
    if (!supabase || busy) return
    const seq = ++request.current
    setPhotos(undefined)
    setBusy(true)
    setError('')
    try {
      const result = await supabase.rpc('open_approved_document', {
        p_reservation_id: id, p_contract_id: item.id, p_submission_id: item.submission,
      })
      if (seq !== request.current) return
      if (result.error) throw new Error(result.error.message)
      setPhotos({ ...result.data, contract: item.id })
      setRevision(v => v + 1)
    } catch (e) {
      if (seq === request.current) setError(e instanceof Error ? e.message : 'Falha ao abrir as fotos.')
    } finally {
      if (seq === request.current) setBusy(false)
    }
  }
  return (
    <dialog ref={modal} className="tenant-docs" aria-labelledby="docs-heading" onCancel={close}>
      <header><strong id="docs-heading">Documentos do Locatário</strong>
        <button type="button" className="button button-secondary" onClick={close}>Fechar</button>
      </header>
      <p>{customer} · Horário de Brasília</p>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {!report && !error && <p>Consultando documentos…</p>}
      {report?.items.length === 0 && <p>Esta reserva ainda não tem contrato.</p>}
      {report?.items.map(item => (
        <section key={item.id}>
          <strong>Contrato v{item.version} · {item.state ?? 'Sem ficha disponível'}</strong>
          {item.name && <p>{item.name}</p>}
          {item.birth && <p>Nascimento em {item.birth.split('-').reverse().join('/')} · {item.age} anos</p>}
          {item.reviewed && <p>{item.state === 'recusado' ? 'Recusado' : 'Aprovado'} por {item.reviewer ?? 'Equipe'} em {stamp(item.reviewed)}</p>}
          {item.state === 'pendente' && <p>Faça a conferência em Contratos → Conferência de documentos.</p>}
          {item.deadline && <p>Fim do acesso à ficha em {stamp(item.deadline)}{item.state === 'aprovado' && item.available ? ' se o cliente não assinar' : ''}.</p>}
          {item.notice === '3de-lgpd-v1' && <p>Aviso anterior. As fotos são apagadas na decisão.</p>}
          {!item.state && <p>Não há envio vigente. A ficha pode ter expirado ou sido removida.</p>}
          {item.available && (photos?.contract === item.id ? (
            <div>
              <button type="button" className="button" onClick={() => setPhotos(undefined)}>Ocultar fotos</button>
              <p>As imagens ficam abertas por até dois minutos. Evite salvar cópias.</p>
              <img src={'data:image/jpeg;base64,' + photos.front} alt="Frente do documento" />
              <img src={'data:image/jpeg;base64,' + photos.back} alt="Verso do documento" />
            </div>
          ) : <button type="button" className="button" disabled={busy} onClick={() => void open(item)}>Ver frente e verso</button>)}
        </section>
      ))}
      {report && <section><strong>Histórico de conferência e acessos</strong>
        <p>Últimos 365 dias, a partir da atualização. A abertura de fotos é registrada.</p>
        {report.events.map((e, index) => <div className="tenant-log" key={index}>
          <b>{e.action}</b> · {stamp(e.at)} {e.version && '· v' + e.version} {e.ref && '· ' + e.ref}
          {e.actor && <div>{e.actor}</div>}
        </div>)}
      </section>}
    </dialog>
  )
}

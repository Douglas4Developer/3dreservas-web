import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { latestAdultBirthDate } from '../../lib/identity-photo'
import {
  identityStatus,
  submitIdentity,
  type IdentityState,
  type SigningLink,
} from '../../services/contract-identity.service'
import { registerPublicSignature } from '../../services/signatures.service'
import type { SigningNotice } from '../../types/database'
import { DocumentPhotoField } from './DocumentPhotoField'
import { DrawnSignature } from './DrawnSignature'

interface Props extends SigningLink {
  notice: SigningNotice
  customer: string
  onSigned: () => void
}

export function ClientSigning({ token, contractId, hash, notice, customer, onSigned }: Props) {
  const [state, setState] = useState<IdentityState | null>(null)
  const [birth, setBirth] = useState('')
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [read, setRead] = useState(false)
  const [accept, setAccept] = useState(false)
  const [drawing, setDrawing] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cutoff = latestAdultBirthDate()
  const refresh = useCallback(async () => {
    const result = await identityStatus({ token, contractId, hash })
    setState(result)
    setError('')
  }, [token, contractId, hash])

  useEffect(() => {
    let active = true
    identityStatus({ token, contractId, hash })
      .then((result) => {
        if (active) setState(result)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [token, contractId, hash])

  // Uma aprovação pode expirar ou perder validade enquanto a página está aberta.
  useEffect(() => {
    if (state !== 'pendente') return
    let active = true
    const timer = window.setInterval(async () => {
      if (document.hidden) return
      try {
        const current = await identityStatus({ token, contractId, hash })
        if (active && current !== 'pendente') {
          setState(current)
          setError('')
        }
      } catch {
        if (active) window.clearInterval(timer)
      }
    }, 20000)
    return () => { active = false; window.clearInterval(timer) }
  }, [state, token, contractId, hash])

  async function send(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (state === 'aprovado') {
        if (!drawing || !accept) throw new Error('Leia o contrato e desenhe a sua assinatura.')
        const current = await identityStatus({ token, contractId, hash })
        if (current !== 'aprovado') {
          setDrawing('')
          setAccept(false)
          setState(current)
          if (current === 'assinado') onSigned()
          if (current === 'novo') setError('A conferência não está mais válida. Envie novamente os documentos.')
          return
        }
        await registerPublicSignature({
          token,
          contractId,
          document_hash: hash,
          notice_version: notice.version,
          signature_data_url: drawing,
        })
        setDrawing('')
        setState('assinado')
        onSigned()
      } else {
        if (!birth || birth > cutoff) throw new Error('O locatário deve ter 18 anos completos hoje.')
        if (!front || !back || !read) throw new Error('Inclua duas fotos e confirme a leitura do aviso.')
        if (front === back) throw new Error('Selecione uma foto diferente para cada lado do documento.')
        const result = await submitIdentity({ token, contractId, hash }, birth, front, back, notice.version)
        setState(result)
        setFront('')
        setBack('')
        setBirth('')
        setRead(false)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível enviar. Tente novamente.')
    } finally {
      setBusy(false)
    }
  }
  function retryStatus() {
    void refresh().catch((e: Error) => setError(e.message))
  }
  const feedback = error ? (
    <div role="alert" className="alert alert-error">
      {error}
    </div>
  ) : null
  if (state === null)
    return (
      <div className="stack-list">
        {feedback ?? <p>Consultando a conferência do documento…</p>}
        {error && (
          <button type="button" className="button button-secondary" onClick={retryStatus}>
            Consultar novamente
          </button>
        )}
      </div>
    )
  if (state === 'pendente')
    return (
      <div className="stack-list">
        <p className="alert alert-success">
          Documento recebido. A equipe vai conferir o nome e a data de nascimento.
        </p>
        <p>A assinatura será liberada após a aprovação. Deixe esta página aberta ou volte pelo mesmo link.</p>
        {feedback}
        <button type="button" className="button button-secondary" onClick={retryStatus}>
          Atualizar conferência
        </button>
      </div>
    )
  if (state === 'assinado') return <p className="alert alert-success">Assinatura do locatário registrada.</p>

  const approved = state === 'aprovado'
  const underage = Boolean(birth && birth > cutoff)
  return (
    <form className="form-grid" onSubmit={send}>
      <p>
        <strong>Locatário</strong>
        <br />
        {customer}
      </p>
      {approved ? (
        <>
          <p className="alert alert-success">Documento conferido. Você já pode assinar.</p>
          <label>
            <span>
              <input
                type="checkbox"
                required
                checked={accept}
                onChange={(e) => setAccept(e.target.checked)}
              />{' '}
              Li e aceito esta versão do contrato, incluindo a cláusula de maioridade e proteção dos dados
              pessoais.
            </span>
          </label>
          <DrawnSignature value={drawing} onChange={setDrawing} />
        </>
      ) : (
        <>
          {state === 'recusado' && (
            <p role="status" className="alert alert-error">
              O documento não foi aprovado. Confira o titular da reserva e envie novamente os dois lados
              legíveis.
            </p>
          )}
          <h3>Identificação para assinatura</h3>
          <p>Informe sua data de nascimento para abrir os campos de foto. Após a conferência, volte aqui para assinar.</p>
          <p>
            Use um documento oficial com foto, como RG, CIN ou CNH, da pessoa indicada na reserva. Deixe
            visíveis nome, foto, nascimento e número usado na reserva. Você pode cobrir a filiação e outros
            dados alheios à conferência.
          </p>
          <label>
            Data de nascimento do locatário
            <input
              type="date"
              autoComplete="bday"
              value={birth}
              required
              max={cutoff}
              onChange={(e) => setBirth(e.target.value)}
            />
          </label>
          {underage && (
            <p role="alert" className="alert alert-error">
              É preciso ter 18 anos completos hoje. Se a locação será feita por outro adulto, peça ao espaço
              para alterar o titular da reserva.
            </p>
          )}
          {birth && !underage && (
            <>
              <DocumentPhotoField side="Frente" value={front} onChange={setFront} />
              <DocumentPhotoField side="Verso" value={back} onChange={setBack} />
            </>
          )}
          {notice.version === '3de-lgpd-v2' && (
            <p>Com a sua assinatura, guardamos as fotos e a data de nascimento em área privada até o fim do 30º dia após a locação para apurar ocorrências. Sem assinatura, a aprovação expira em sete dias. Leia os prazos e seus direitos abaixo.</p>
          )}
          <details>
            <summary>Como o 3DEventos usa os documentos</summary>
            {notice.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </details>
          <label>
            <span>
              <input type="checkbox" checked={read} required onChange={(e) => setRead(e.target.checked)} /> Li
              a cláusula sobre os dados pessoais e declaro que o documento é meu.
            </span>
          </label>
        </>
      )}
      {feedback}
      <button
        className="button"
        type="submit"
        disabled={busy || (approved ? !drawing || !accept : !birth || underage || !read || !front || !back)}
      >
        {busy ? 'Enviando…' : approved ? 'Assinar contrato' : 'Enviar para conferência'}
      </button>
    </form>
  )
}

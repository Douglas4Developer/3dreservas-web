import { useRef, useState, type PointerEvent } from 'react'
import './sign-wide.css'

export function DrawnSignature({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const small = useRef<HTMLCanvasElement>(null)
  const large = useRef<HTMLCanvasElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const active = useRef<number | null>(null)
  const [hasInk, setHasInk] = useState(false)

  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget
    const rect = c.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    // A superfície é girada 90° via CSS quando o telefone permanece em retrato.
    const rotated = c === large.current && rect.height > rect.width
    return rotated ? [y * c.width, (1 - x) * c.height] as const : [x * c.width, y * c.height] as const
  }
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (active.current !== null || e.button !== 0) return
    const ctx = e.currentTarget.getContext('2d')
    if (!ctx) return
    e.preventDefault()
    active.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    const [x, y] = point(e)
    ctx.beginPath()
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 4
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.moveTo(x, y)
    ctx.lineTo(x + 0.1, y + 0.1)
    ctx.stroke()
    if (e.currentTarget === small.current) onChange('')
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (active.current !== e.pointerId) return
    const ctx = e.currentTarget.getContext('2d')
    const [x, y] = point(e)
    ctx?.lineTo(x, y)
    ctx?.stroke()
    ctx?.beginPath()
    ctx?.moveTo(x, y)
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (active.current !== e.pointerId) return
    active.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (e.currentTarget === large.current) setHasInk(true)
    else onChange(e.currentTarget.toDataURL('image/png'))
  }
  function copy(from: HTMLCanvasElement | null, to: HTMLCanvasElement | null) {
    if (!to) return
    const ctx = to.getContext('2d')
    ctx?.clearRect(0, 0, to.width, to.height)
    if (from) ctx?.drawImage(from, 0, 0)
  }
  function expand() {
    copy(value ? small.current : null, large.current)
    setHasInk(Boolean(value))
    dialog.current?.showModal()
  }
  function close(save: boolean) {
    if (save && large.current && hasInk) {
      copy(large.current, small.current)
      onChange(large.current.toDataURL('image/png'))
    }
    active.current = null
    dialog.current?.close()
    copy(null, large.current)
  }
  const pad = {
    width: 1320, height: 525, onPointerDown: start, onPointerMove: move,
    onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
  }
  return (
    <div className="signature-card">
      <strong>Assine como no documento</strong>
      <button className="button" type="button" onClick={expand}>Assinar com o celular deitado</button>
      <small>Gire o celular para ter mais espaço. Se a rotação estiver bloqueada, o quadro se ajusta sozinho.</small>
      <canvas ref={small} {...pad} className="signature-canvas" aria-label="Quadro para desenhar a assinatura"
        style={{ width: '100%', height: 'auto', touchAction: 'none' }} />
      <div className="contract-action-row">
        <button className="button button-secondary" type="button" onClick={() => { copy(null, small.current); onChange('') }}>Limpar assinatura</button>
        <small>{value ? 'Assinatura desenhada.' : 'Quadro disponível para assinar.'}</small>
      </div>
      <dialog ref={dialog} className="sign-wide" aria-label="Assinatura ampliada" onCancel={e => { e.preventDefault(); close(false) }}>
        <div className="sign-surface">
          <div className="sign-tools">
            <button type="button" onClick={() => close(false)}>Voltar</button>
            <button type="button" onClick={() => { copy(null, large.current); setHasInk(false) }}>Limpar</button>
            <button type="button" disabled={!hasInk} onClick={() => close(true)}>Usar assinatura</button>
          </div>
          <canvas {...pad} ref={large} aria-label="Assinatura em modo horizontal" />
          <small>Assine no quadro. Você confirma o contrato na próxima etapa.</small>
        </div>
      </dialog>
    </div>
  )
}

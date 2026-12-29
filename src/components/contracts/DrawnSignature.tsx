import { useRef, type PointerEvent } from 'react'

export function DrawnSignature({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const active = useRef<number | null>(null)
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget
    const rect = c.getBoundingClientRect()
    return [
      ((e.clientX - rect.left) * c.width) / rect.width,
      ((e.clientY - rect.top) * c.height) / rect.height,
    ] as const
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
    onChange('')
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
    onChange(e.currentTarget.toDataURL('image/png'))
  }
  function clear() {
    const c = canvas.current
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    onChange('')
  }
  return (
    <div className="signature-card">
      <strong>Assine com o dedo ou o mouse</strong>
      <canvas
        ref={canvas}
        className="signature-canvas"
        width={880}
        height={350}
        aria-label="Quadro para desenhar a assinatura"
        style={{ width: '100%', height: 'auto', touchAction: 'none' }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      <div className="contract-action-row">
        <button className="button button-secondary" type="button" onClick={clear}>
          Limpar assinatura
        </button>
        <small>{value ? 'Assinatura desenhada.' : 'Quadro disponível para assinar.'}</small>
      </div>
    </div>
  )
}

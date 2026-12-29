import { useState } from 'react'
import { invokeEdgeFunction } from '../../lib/supabase'

export function ContractPdfButton({ contractId, token }: { contractId: string; token?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download() {
    setBusy(true)
    setError('')
    try {
      const { url } = await invokeEdgeFunction<{ url: string }>('get-contract-pdf', {
        body: { contractId, token },
        requiresAuth: token === undefined,
      })
      window.location.assign(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível baixar o PDF.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <button
        className="button button-secondary"
        type="button"
        disabled={busy}
        onClick={() => void download()}
      >
        {busy ? 'Preparando PDF…' : 'Baixar PDF do contrato'}
      </button>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

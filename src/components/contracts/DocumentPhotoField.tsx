import { useId, useRef, useState } from 'react'
import { prepareIdentityPhoto } from '../../lib/identity-photo'

interface Props {
  side: 'Frente' | 'Verso'
  value: string
  onChange: (photo: string) => void
}

export function DocumentPhotoField({ side, value, onChange }: Props) {
  const id = useId()
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function choose(file?: File) {
    if (!file) return
    setBusy(true)
    setError('')
    onChange('')
    try {
      onChange(await prepareIdentityPhoto(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível carregar a foto.')
    } finally {
      setBusy(false)
    }
  }
  const fileProps = {
    type: 'file',
    hidden: true,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.currentTarget.files?.[0]
      e.currentTarget.value = ''
      void choose(file)
    },
  }
  return (
    <fieldset className="signature-card" disabled={busy} aria-describedby={id}>
      <legend>{side} do documento</legend>
      <input
        {...fileProps}
        ref={camera}
        aria-label={'Câmera: ' + side}
        accept="image/*"
        capture="environment"
      />
      <input
        {...fileProps}
        ref={library}
        aria-label={'Arquivo: ' + side}
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
      />
      <div className="contract-action-row">
        <button className="button button-secondary" type="button" onClick={() => camera.current?.click()}>
          Tirar foto
        </button>
        <button className="button button-secondary" type="button" onClick={() => library.current?.click()}>
          Escolher arquivo
        </button>
      </div>
      <small id={id} aria-live="polite">
        {busy
          ? 'Preparando foto…'
          : value
            ? 'Foto selecionada. Você pode trocá-la antes de enviar.'
            : 'Inclua os quatro cantos, com os dados legíveis.'}
      </small>
      {value && (
        <img
          src={'data:image/jpeg;base64,' + value}
          alt={'Prévia da foto: ' + side}
          style={{ maxWidth: '100%', maxHeight: 180, objectFit: 'contain' }}
        />
      )}
      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}
    </fieldset>
  )
}

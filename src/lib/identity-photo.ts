// Mantém a comparação de datas civis usada pelo PostgreSQL em Goiânia.
export function latestAdultBirthDate(now = new Date()) {
  const [year, month, day] = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number)
  const birthYear = year - 18
  const lastDay = new Date(Date.UTC(birthYear, month, 0)).getUTCDate()
  return [birthYear, String(month).padStart(2, '0'), String(Math.min(day, lastDay)).padStart(2, '0')].join(
    '-',
  )
}

// Redimensiona no aparelho e retira os metadados da câmera antes de qualquer envio.
export async function prepareIdentityPhoto(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Escolha uma foto com até 20 MB.')
  if (
    !/^image\/(jpe?g|pjpeg|png|webp|heic|heif)$/i.test(file.type) &&
    !(file.type === '' && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))
  ) {
    throw new Error('Escolha uma foto JPG, PNG ou WebP ou use a câmera do celular.')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new Error('Não foi possível abrir essa foto. Tire outra ou selecione um JPG, PNG ou WebP.')
    }
    const canvas = document.createElement('canvas')
    let scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Seu navegador não conseguiu preparar a foto.')
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const encoded = canvas.toDataURL('image/jpeg', 0.86).split(',')[1]
      if (encoded && encoded.length <= 1048576) return encoded
      scale *= 0.8
    }
    throw new Error('A foto ficou muito grande. Aproxime o documento e fotografe de novo.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

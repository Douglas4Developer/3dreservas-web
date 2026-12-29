import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import {
  adminClient,
  appUrl,
  prepareReservationContract,
  corsHeaders,
  ensureSecureLink,
  jsonResponse,
  queueOrSendWhatsapp,
  requireAuthenticatedUser,
} from '../_shared/index.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const auth = await requireAuthenticatedUser(req)
    if (auth.error) return auth.error

    const { reservationId, contractTermsJson } = await req.json()
    if (!reservationId) return jsonResponse({ error: 'reservationId é obrigatório.' }, 400)

    const { data: reservation, error: reservationError } = await adminClient
      .from('reservations')
      .select('*')
      .eq('id', reservationId)
      .single()

    if (reservationError || !reservation) return jsonResponse({ error: 'Reserva não encontrada.' }, 404)

    const updatedContract = await prepareReservationContract(reservation, { regenerate: true, terms: contractTermsJson })

    const viewLink = await ensureSecureLink({
      reservationId: reservation.id,
      type: 'contract_view',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    const signLink = await ensureSecureLink({
      reservationId: reservation.id,
      type: 'contract_sign',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })

    if (reservation.status === 'reservado') {
      await queueOrSendWhatsapp({
        reservationId: reservation.id,
        phone: reservation.customer_phone,
        templateName: 'contract_ready',
        messageBody: `Olá, ${reservation.customer_name}. Seu contrato do 3Deventos está pronto. Visualize: ${appUrl}/contrato/${viewLink.token} | Assine: ${appUrl}/contrato/${signLink.token}`,
      })
    }

    return jsonResponse({
      contract: updatedContract,
      viewUrl: `${appUrl}/contrato/${viewLink.token}`,
      signUrl: `${appUrl}/contrato/${signLink.token}`,
      previewUrl: `${appUrl}/contrato/${viewLink.token}`,
    })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Erro interno.' }, 500)
  }
})

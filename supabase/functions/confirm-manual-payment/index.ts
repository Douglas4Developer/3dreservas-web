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

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const auth = await requireAuthenticatedUser(req)
    if (auth.error) return auth.error

    const body = await req.json()
    const reservationId = body.reservationId as string
    const amount = Number(body.amount)
    const paymentMethodLabel = body.paymentMethodLabel ?? 'pix_manual'
    const confirmationNotes = body.confirmationNotes ?? null

    if (!reservationId || !amount || Number.isNaN(amount) || amount <= 0) {
      return jsonResponse({ error: 'reservationId e amount são obrigatórios.' }, 400)
    }

    const { data: reservation, error: reservationError } = await adminClient
      .from('reservations')
      .select('*')
      .eq('id', reservationId)
      .single()

    if (reservationError || !reservation) {
      return jsonResponse({ error: 'Reserva não encontrada.' }, 404)
    }

    const now = new Date().toISOString()

    await adminClient
      .from('payment_orders')
      .update({ status: 'cancelled', updated_at: now })
      .eq('reservation_id', reservationId)
      .eq('status', 'pending')

    const { data: existingPayment, error: existingPaymentError } = await adminClient
      .from('payments')
      .select('*')
      .eq('reservation_id', reservationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existingPaymentError) {
      return jsonResponse({ error: existingPaymentError.message }, 400)
    }

    if (existingPayment) {
      const { error } = await adminClient
        .from('payments')
        .update({
          amount,
          status: 'pago',
          provider: 'manual',
          provider_reference: `manual-${Date.now()}`,
          payment_method_label: paymentMethodLabel,
          paid_at: now,
          confirmed_by: auth.user?.id ?? null,
          confirmation_notes: confirmationNotes,
          updated_at: now,
        })
        .eq('id', existingPayment.id)

      if (error) return jsonResponse({ error: error.message }, 400)
    } else {
      const { error } = await adminClient.from('payments').insert({
        reservation_id: reservationId,
        amount,
        status: 'pago',
        provider: 'manual',
        provider_reference: `manual-${Date.now()}`,
        payment_method_label: paymentMethodLabel,
        paid_at: now,
        confirmed_by: auth.user?.id ?? null,
        confirmation_notes: confirmationNotes,
      })

      if (error) return jsonResponse({ error: error.message }, 400)
    }

    const { error: reservationUpdateError } = await adminClient
      .from('reservations')
      .update({
        status: 'reservado',
        expires_at: null,
        entry_due_at: null,
        updated_at: now,
      })
      .eq('id', reservationId)

    if (reservationUpdateError) return jsonResponse({ error: reservationUpdateError.message }, 400)

    const reservationForContract = { ...reservation, status: 'reservado', expires_at: null, entry_due_at: null, updated_at: now }

    const contractWithPreview = await prepareReservationContract(reservationForContract)

    const contractViewLink = await ensureSecureLink({
      reservationId,
      type: 'contract_view',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    })

    const contractSignLink = await ensureSecureLink({
      reservationId,
      type: 'contract_sign',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    })

    const statusLink = await ensureSecureLink({
      reservationId,
      type: 'status',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    })

    await queueOrSendWhatsapp({
      reservationId,
      phone: reservation.customer_phone,
      templateName: 'manual_payment_confirmed',
      messageBody: `Olá, ${reservation.customer_name}. Confirmamos sua entrada no 3Deventos. Acompanhe sua reserva: ${appUrl}/minha-reserva/${statusLink.token} | Contrato: ${appUrl}/contrato/${contractViewLink.token} | Assinatura: ${appUrl}/contrato/${contractSignLink.token}`,
    })

    return jsonResponse({
      ok: true,
      contract: contractWithPreview,
      statusUrl: `${appUrl}/minha-reserva/${statusLink.token}`,
      contractViewUrl: `${appUrl}/contrato/${contractViewLink.token}`,
      contractSignUrl: `${appUrl}/contrato/${contractSignLink.token}`,
      previewUrl: `${appUrl}/contrato/${contractViewLink.token}`,
    })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Erro interno.' }, 500)
  }
})

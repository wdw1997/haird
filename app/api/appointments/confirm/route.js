import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createCalendarEvent, getAvailabilitySlots, isSlotFree, zonedTimeToUtcISO } from '@/lib/google-calendar'
import { sendSms } from '@/lib/send-sms'
import { checkBookingCapacity } from '@/lib/booking-capacity'
import { confirmationText, declineText } from '@/lib/sms-templates'
import { stripBookingCode } from '@/lib/booking-code'
import { writeAudit } from '@/lib/audit-log'
import { redactCardNumbers } from '@/lib/redact'

export const dynamic = 'force-dynamic'

const SEND_DECLINE_SMS = true

async function notifyCustomer({ supabaseAdmin, stylist, reqRow, body }) {
  if (!reqRow.sms_consent) return { sent: false, reason: 'no_consent' }
  return sendSms({ supabaseAdmin, stylist, to: reqRow.phone_number, body, clientId: reqRow.client_id })
}

export async function POST(req) {
  const supabaseAdmin = getSupabaseAdmin()

  const authHeader = req.headers.get('authorization')
  const token = authHeader?.replace('Bearer ', '')
  if (!token) {
    return Response.json({ error: 'Please log in first' }, { status: 401 })
  }

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) {
    return Response.json({ error: 'Session expired' }, { status: 401 })
  }

  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) {
    return Response.json({ error: 'Account not found' }, { status: 404 })
  }

  const { requestId, action, manualDate, manualTime, manualDurationMin, overrideConflict, depositResolution, depositReference } = await req.json()
  if (!requestId || !['confirm', 'decline'].includes(action)) {
    return Response.json({ error: 'Invalid parameters' }, { status: 400 })
  }

  const { data: reqRow } = await supabaseAdmin
    .from('appointment_requests').select('*').eq('id', requestId).eq('stylist_id', stylist.id).maybeSingle()
  if (!reqRow) {
    return Response.json({ error: 'Appointment request not found' }, { status: 404 })
  }

  // A request waiting for a deposit / card is confirmed by the salon once it has seen
  // the deposit or the saved card in its own payment system (or chooses to waive it).
  if (reqRow.status && !['pending', 'awaiting_deposit'].includes(reqRow.status)) {
    return Response.json({ error: 'This request has already been handled.' }, { status: 409 })
  }

  // Confirming a held booking must say what happened with the deposit / card, so the record
  // can later tell "paid" from "waived". The system cannot see the payment itself.
  const heldForDeposit = reqRow.status === 'awaiting_deposit'
  if (action === 'confirm' && heldForDeposit && !['received', 'waived'].includes(depositResolution)) {
    return Response.json({ error: 'Please choose "received" (you saw it in your payment system) or "waive".' }, { status: 400 })
  }
  const cleanReference = depositResolution === 'received'
    ? redactCardNumbers(String(depositReference || '').trim().slice(0, 60)) || null
    : null

  const { data: biz } = await supabaseAdmin
    .from('business_settings')
    .select('timezone, business_name, address, contact_phone, max_concurrent_bookings, services')
    .eq('stylist_id', stylist.id)
    .maybeSingle()
  const timeZone = biz?.timezone || 'America/New_York'
  const maxConcurrent = Math.max(1, Number(biz?.max_concurrent_bookings) || 1)

  if (action === 'decline') {
    const { data: declinedRow, error: declineError } = await supabaseAdmin
      .from('appointment_requests')
      .update({ status: 'declined' })
      .eq('id', requestId)
      .eq('stylist_id', stylist.id)
      .in('status', ['pending', 'awaiting_deposit'])
      .select('id')
      .maybeSingle()

    if (declineError) {
      console.error('Failed to decline appointment request:', declineError)
      return Response.json({ error: 'Failed to decline this appointment. Please try again.' }, { status: 500 })
    }
    if (!declinedRow) {
      return Response.json({ error: 'This request has already been handled.' }, { status: 409 })
    }

    let sms = { sent: false, reason: 'disabled' }
    if (SEND_DECLINE_SMS) {
      if (!reqRow.requested_start) {
        sms = { sent: false, reason: 'missing_time' }
      } else {
        let customerName = null
        if (reqRow.client_id) {
          const { data: clientRow } = await supabaseAdmin
            .from('clients').select('name').eq('id', reqRow.client_id).maybeSingle()
          customerName = clientRow?.name || null
        }
        sms = await notifyCustomer({
          supabaseAdmin,
          stylist,
          reqRow,
          body: declineText({
            name: customerName,
            startISO: reqRow.requested_start,
            timeZone,
          }),
        })
      }
    }
    return Response.json({ success: true, sms })
  }

  let startISO, endISO
  if (manualDate && manualTime) {
    startISO = zonedTimeToUtcISO(manualDate, manualTime, timeZone)
    endISO = new Date(new Date(startISO).getTime() + (manualDurationMin || 60) * 60000).toISOString()
  } else {
    startISO = reqRow.requested_start
    endISO = reqRow.requested_end
    if (!startISO || !endISO) {
      return Response.json({
        error: 'This request has no time on file — please enter a date and time to confirm it.',
        needsManualTime: true,
      }, { status: 400 })
    }
  }

  // Capacity rules are mandatory and cannot be bypassed by the calendar-conflict override.
  try {
    const capacity = await checkBookingCapacity({
      supabaseAdmin, stylistId: stylist.id, service: reqRow.service_type,
      startISO, endISO, excludeRequestId: reqRow.id,
    })
    if (!capacity.ok) {
      return Response.json({ error: capacity.reason === 'service_capacity'
        ? `This service has reached its simultaneous limit of ${capacity.limit}.`
        : `This time has reached the salon-wide simultaneous limit of ${capacity.limit}.`, hasConflict: true }, { status: 409 })
    }
  } catch (err) {
    console.error('Booking capacity check failed:', err)
    return Response.json({ error: 'Could not verify booking capacity. Please try again.' }, { status: 503 })
  }

  if (!overrideConflict) {
    try {
      const busy = await getAvailabilitySlots(stylist.id, startISO, endISO, maxConcurrent, timeZone)
      if (!isSlotFree(busy, startISO, endISO, maxConcurrent)) {
        return Response.json({
          error: maxConcurrent > 1
            ? `This time has reached your concurrent limit of ${maxConcurrent} appointments.`
            : 'This time overlaps with an existing appointment on your calendar.',
          hasConflict: true,
        }, { status: 409 })
      }
    } catch (err) {
      console.error('Calendar availability check failed:', err)
      return Response.json({ error: 'Could not verify Google Calendar availability. Please try again.' }, { status: 503 })
    }
  }

  try {
    const createdEvent = await createCalendarEvent(stylist.id, {
      summary: `Appointment: ${reqRow.service_type || 'Service'}`,
      description: `Customer phone: ${reqRow.phone_number}\nNotes: ${stripBookingCode(reqRow.notes)}`,
      startISO,
      endISO,
      timeZone,
    })
    await supabaseAdmin.from('appointment_requests')
      .update({
        status: 'confirmed',
        requested_start: startISO,
        requested_end: endISO,
        ...(heldForDeposit ? { deposit_confirmed_at: new Date().toISOString(), deposit_resolution: depositResolution, deposit_reference: cleanReference } : {}),
        ...(createdEvent?.id ? { google_event_id: createdEvent.id } : {}),
      })
      .eq('id', requestId)

    // Evidence: what the owner said about the deposit / card when confirming.
    if (heldForDeposit) {
      await writeAudit(supabaseAdmin, req, {
        stylistId: stylist.id, requestId, phone: reqRow.phone_number, actor: 'owner',
        eventType: depositResolution === 'waived'
          ? 'deposit_waived_and_confirmed'
          : reqRow.deposit_mode === 'card_on_file' ? 'card_saved_confirmed' : 'deposit_received_confirmed',
        details: { mode: reqRow.deposit_mode, amount_cents: reqRow.deposit_amount_cents ?? null, resolution: depositResolution, reference: cleanReference },
      }).catch((e) => console.error('[confirm] audit write failed:', e))
    }

    let customerName = null
    if (reqRow.client_id) {
      const { data: clientRow } = await supabaseAdmin.from('clients').select('name').eq('id', reqRow.client_id).maybeSingle()
      customerName = clientRow?.name || null
    }
    const sms = await notifyCustomer({
      supabaseAdmin, stylist, reqRow,
      body: confirmationText({ name: customerName, startISO, timeZone }),
    })
    return Response.json({ success: true, sms })
  } catch (err) {
    console.error('Failed to write confirmed appointment to calendar:', err)
    return Response.json({ error: 'Failed to write to calendar — please check your Google Calendar connection' }, { status: 500 })
  }
}

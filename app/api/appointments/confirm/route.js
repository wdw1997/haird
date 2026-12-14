import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createCalendarEvent, getFreeBusy, isSlotFree, zonedTimeToUtcISO } from '@/lib/google-calendar'
import { sendSms } from '@/lib/send-sms'
import { confirmationText, declineText } from '@/lib/sms-templates'

export const dynamic = 'force-dynamic'

// The SMS provider has approved the appointment-decline sample.
const SEND_DECLINE_SMS = true

// Texts go out only AFTER the owner acts, so a customer is never told
// "confirmed" for something that isn't. Skipped (not failed) when the
// customer never agreed to be texted — e.g. a callback request.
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

  // manualDate/manualTime/manualDurationMin carry whatever time is showing
  // in the Settings page's editable fields for this request — either the
  // customer's original requested time, or a time the owner changed it to.
  const { requestId, action, manualDate, manualTime, manualDurationMin, overrideConflict } = await req.json()
  if (!requestId || !['confirm', 'decline'].includes(action)) {
    return Response.json({ error: 'Invalid parameters' }, { status: 400 })
  }

  const { data: reqRow } = await supabaseAdmin
    .from('appointment_requests').select('*').eq('id', requestId).eq('stylist_id', stylist.id).maybeSingle()
  if (!reqRow) {
    return Response.json({ error: 'Appointment request not found' }, { status: 404 })
  }

  // Guards against a double click (or two open tabs) booking the same
  // request twice and texting the customer twice.
  if (reqRow.status && reqRow.status !== 'pending') {
    return Response.json({ error: 'This request has already been handled.' }, { status: 409 })
  }

  const { data: biz } = await supabaseAdmin
    .from('business_settings').select('timezone, business_name, address, contact_phone').eq('stylist_id', stylist.id).maybeSingle()
  const timeZone = biz?.timezone || 'America/New_York'
  const bizName = biz?.business_name || stylist.name || 'Your stylist'

  if (action === 'decline') {
    // Atomically move only a pending request to declined. This prevents two
    // concurrent clicks/tabs from sending the same decline SMS twice.
    const { data: declinedRow, error: declineError } = await supabaseAdmin
      .from('appointment_requests')
      .update({ status: 'declined' })
      .eq('id', requestId)
      .eq('stylist_id', stylist.id)
      .eq('status', 'pending')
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

  // The owner can always adjust the time before confirming — the Settings
  // page now pre-fills manualDate/manualTime from the customer's requested
  // time for every pending request, so whatever is sent here (edited or
  // not) is what actually gets booked. Only fall back to the stored
  // requested_start/end if the owner's card somehow didn't send one — and
  // if there's nothing there either (a request that predates the calendar
  // connection, with no time on file at all), ask for one explicitly.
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

  // Check for a real conflict before committing to the calendar. Without
  // this, two customers can be confirmed into the exact same slot — the
  // manual-confirm path previously wrote straight to the calendar with no
  // availability check at all.
  if (!overrideConflict) {
    try {
      const busy = await getFreeBusy(stylist.id, startISO, endISO)
      if (!isSlotFree(busy, startISO, endISO)) {
        return Response.json({
          error: 'This time overlaps with an existing appointment on your calendar.',
          hasConflict: true,
        }, { status: 409 })
      }
    } catch (err) {
      // A failed availability check shouldn't silently block a confirmation —
      // fall through and let createCalendarEvent below surface a real error
      // (e.g. auth failure) if the connection itself is the problem.
      console.error('Free/busy check failed, proceeding without it:', err)
    }
  }

  try {
    const createdEvent = await createCalendarEvent(stylist.id, {
      summary: `Appointment: ${reqRow.service_type || 'Service'}`,
      description: `Customer phone: ${reqRow.phone_number}\nNotes: ${reqRow.notes || ''}`,
      startISO,
      endISO,
      timeZone,
    })
    await supabaseAdmin.from('appointment_requests')
      .update({
        status: 'confirmed',
        requested_start: startISO,
        requested_end: endISO,
        ...(createdEvent?.id ? { google_event_id: createdEvent.id } : {}),
      })
      .eq('id', requestId)

    // The calendar write already succeeded — a failed text must not turn
    // this into an error, so the result is just reported back to the owner.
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

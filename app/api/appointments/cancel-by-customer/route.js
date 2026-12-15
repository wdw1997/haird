import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { deleteCalendarEvent } from '@/lib/google-calendar'
import { sendSms } from '@/lib/send-sms'
import { ownerCancelText } from '@/lib/sms-templates'

export const dynamic = 'force-dynamic'

// The owner cancels a CONFIRMED booking: frees the slot, removes the Google
// Calendar event and (optionally) texts the customer.
export async function POST(req) {
  const supabaseAdmin = getSupabaseAdmin()

  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Please log in first' }, { status: 401 })

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) return Response.json({ error: 'Session expired' }, { status: 401 })

  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) return Response.json({ error: 'Account not found' }, { status: 404 })

  const { requestId, notifyCustomer = true } = await req.json()
  if (!requestId) return Response.json({ error: 'Invalid parameters' }, { status: 400 })

  const { data: reqRow } = await supabaseAdmin
    .from('appointment_requests').select('*').eq('id', requestId).eq('stylist_id', stylist.id).maybeSingle()
  if (!reqRow) return Response.json({ error: 'Booking not found' }, { status: 404 })
  if (reqRow.status !== 'confirmed') {
    return Response.json({ error: 'Only confirmed bookings can be cancelled here.' }, { status: 409 })
  }

  // Atomic: only one request can move this booking from confirmed to cancelled,
  // so a double click cannot delete the event or text the customer twice.
  const { data: cancelled, error: updateError } = await supabaseAdmin
    .from('appointment_requests')
    .update({ status: 'cancelled' })
    .eq('id', requestId)
    .eq('stylist_id', stylist.id)
    .eq('status', 'confirmed')
    .select('id')
    .maybeSingle()
  if (updateError) {
    console.error('Owner cancel failed:', updateError)
    return Response.json({ error: 'Could not cancel this booking. Please try again.' }, { status: 500 })
  }
  if (!cancelled) return Response.json({ error: 'This booking was already handled.' }, { status: 409 })

  // The booking is cancelled in the database from here on; the rest is best effort.
  let calendar = 'none'
  if (reqRow.google_event_id) {
    try {
      const gone = await deleteCalendarEvent(stylist.id, reqRow.google_event_id)
      calendar = gone ? 'deleted' : 'failed'
    } catch (err) {
      console.error('Could not delete the Google Calendar event:', err)
      calendar = 'failed'
    }
  }

  let sms = { sent: false, reason: 'skipped' }
  if (notifyCustomer) {
    if (!reqRow.sms_consent) {
      sms = { sent: false, reason: 'no_consent' }
    } else if (!reqRow.requested_start) {
      sms = { sent: false, reason: 'missing_time' }
    } else {
      const { data: biz } = await supabaseAdmin
        .from('business_settings').select('timezone').eq('stylist_id', stylist.id).maybeSingle()
      let customerName = null
      if (reqRow.client_id) {
        const { data: clientRow } = await supabaseAdmin
          .from('clients').select('name').eq('id', reqRow.client_id).maybeSingle()
        customerName = clientRow?.name || null
      }
      sms = await sendSms({
        supabaseAdmin, stylist, to: reqRow.phone_number, clientId: reqRow.client_id,
        body: ownerCancelText({ name: customerName, startISO: reqRow.requested_start, timeZone: biz?.timezone || 'America/New_York' }),
      })
      if (!sms.sent) console.error('[owner-cancel] customer SMS not sent:', sms.reason, reqRow.phone_number)
    }
  }

  return Response.json({ success: true, calendar, sms })
}

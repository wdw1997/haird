import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { deleteCalendarEvent } from '@/lib/google-calendar'
import { sendEmail } from '@/lib/resend-client'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeBookingCode, extractBookingCode, codesMatch } from '@/lib/booking-code'
import { redactCardNumbers } from '@/lib/redact'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

export async function POST(req) {
  try {
    const { requestId, phone, bookingCode, reason } = await req.json()
    const normalized = normalizeUsPhone(phone)
    const inputCode = normalizeBookingCode(bookingCode)
    const cleanReason = typeof reason === 'string' ? redactCardNumbers(reason.trim().slice(0, 300)) : ''

    if (!UUID_RE.test(String(requestId || '')) || !normalized) {
      return Response.json({ error: 'Invalid request.' }, { status: 400 })
    }

    const ip = getClientIp(req)
    const rl = await checkRateLimit({ key: `cancel:${ip}:${requestId}`, max: 5, windowMs: 60_000 })
    if (!rl.allowed) {
      return Response.json(
        { error: 'Too many cancellation attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      )
    }

    const byPhone = await checkRateLimit({ key: `cancel:phone:${normalized}`, max: 10, windowMs: 60_000 })
    if (!byPhone.allowed) {
      return Response.json(
        { error: 'Too many cancellation attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(byPhone.retryAfterSec) } }
      )
    }

    const supabaseAdmin = getSupabaseAdmin()
    const { data: appt, error: fetchErr } = await supabaseAdmin
      .from('appointment_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle()

    if (fetchErr || !appt) {
      return Response.json({ error: 'Appointment not found.' }, { status: 404 })
    }

    // Phone AND booking code must both match. A booking that has no code on
    // file (e.g. entered by the owner by hand) cannot be cancelled online.
    // One message for both failures, so it does not reveal which part was wrong.
    if (appt.phone_number !== normalized || !codesMatch(extractBookingCode(appt), inputCode)) {
      return Response.json(
        { error: 'We could not verify this booking. Please check your phone number and booking code, or contact the salon.' },
        { status: 403 }
      )
    }

    if (appt.status === 'cancelled') {
      return Response.json({ ok: true, alreadyCancelled: true })
    }

    // Atomic: only one request can move a pending/confirmed booking to
    // cancelled, so a double click cannot delete the calendar event or email
    // the owner twice.
    const { data: cancelled, error: updateErr } = await supabaseAdmin
      .from('appointment_requests')
      .update({ status: 'cancelled', cancel_reason: cleanReason || null })
      .eq('id', requestId)
      .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
      .select('id')
      .maybeSingle()

    if (updateErr) throw updateErr
    if (!cancelled) {
      return Response.json(
        { error: 'This appointment has already been handled and cannot be cancelled online.' },
        { status: 409 }
      )
    }

    if (appt.google_event_id) {
      try {
        await deleteCalendarEvent(appt.stylist_id, appt.google_event_id)
      } catch (calErr) {
        console.error('Failed to delete Google Calendar event:', calErr)
      }
    }

    const { data: stylist } = await supabaseAdmin
      .from('stylists')
      .select('email, name')
      .eq('id', appt.stylist_id)
      .maybeSingle()

    const { data: biz } = await supabaseAdmin
      .from('business_settings')
      .select('timezone')
      .eq('stylist_id', appt.stylist_id)
      .maybeSingle()

    if (stylist?.email) {
      try {
        const tz = biz?.timezone || 'America/New_York'
        const timeLabel = appt.requested_start
          ? new Date(appt.requested_start).toLocaleString('en-US', {
              timeZone: tz,
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })
          : 'Not specified'

        await sendEmail({
          to: stylist.email,
          subject: `Appointment cancelled by ${escapeHtml(appt.phone_number)}`,
          html: `<p>Hi ${escapeHtml(stylist.name || 'there')},</p>
            <p>A customer cancelled their appointment via your booking page.</p>
            <ul>
              <li><strong>Phone:</strong> ${escapeHtml(appt.phone_number)}</li>
              <li><strong>Service:</strong> ${escapeHtml(appt.service_type || 'Service')}</li>
              <li><strong>Time:</strong> ${escapeHtml(timeLabel)} (${escapeHtml(tz)})</li>
              ${cleanReason ? `<li><strong>Reason:</strong> ${escapeHtml(cleanReason)}</li>` : ''}
            </ul>
            <p><a href="${process.env.NEXT_PUBLIC_APP_URL}/settings">View your dashboard</a></p>`,
        })
      } catch (mailErr) {
        console.error('Owner cancellation email failed:', mailErr)
      }
    }

    return Response.json({ ok: true })
  } catch (err) {
    console.error('Customer cancel error:', err)
    return Response.json({ error: 'Failed to cancel appointment.' }, { status: 500 })
  }
}

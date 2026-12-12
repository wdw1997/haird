import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { deleteCalendarEvent } from '@/lib/google-calendar'
import { sendEmail } from '@/lib/resend-client'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function extractStoredCode(appt) {
  if (appt?.booking_code) return String(appt.booking_code).trim().toUpperCase()
  const m = String(appt?.notes || '').match(/\[Code:([A-Z0-9]{4,10})\]/i)
  return m ? m[1].toUpperCase() : ''
}

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

export async function POST(req) {
  try {
    const { requestId, phone, bookingCode, reason } = await req.json()
    const normalized = normalizeUsPhone(phone)
    const inputCode = String(bookingCode || '').trim().toUpperCase()
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : ''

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

    const supabaseAdmin = getSupabaseAdmin()
    const { data: appt, error: fetchErr } = await supabaseAdmin
      .from('appointment_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle()

    if (fetchErr || !appt) {
      return Response.json({ error: 'Appointment not found.' }, { status: 404 })
    }

    if (appt.phone_number !== normalized) {
      return Response.json({ error: 'Phone number does not match.' }, { status: 403 })
    }

    const storedCode = extractStoredCode(appt)
    if (storedCode && inputCode !== storedCode) {
      return Response.json(
        { error: 'Invalid or missing booking code. Please enter the code shown when you booked.' },
        { status: 403 }
      )
    }

    if (appt.status === 'cancelled') {
      return Response.json({ ok: true, alreadyCancelled: true })
    }

    const { error: updateErr } = await supabaseAdmin
      .from('appointment_requests')
      .update({ status: 'cancelled' })
      .eq('id', requestId)

    if (updateErr) throw updateErr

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

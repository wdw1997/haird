import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { deleteCalendarEvent } from '@/lib/google-calendar'
import { sendEmail } from '@/lib/resend-client'

export const dynamic = 'force-dynamic'

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

export async function POST(req) {
  try {
    const { requestId, phone, reason } = await req.json()
    const normalized = normalizeUsPhone(phone)

    if (!requestId || !normalized) {
      return Response.json({ error: 'Invalid request.' }, { status: 400 })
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
              ${reason ? `<li><strong>Reason:</strong> ${escapeHtml(reason)}</li>` : ''}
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

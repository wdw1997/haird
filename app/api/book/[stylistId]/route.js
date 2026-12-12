import crypto from 'crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isWebChatEnabled } from '@/lib/web-chat'
import { normalizeUsPhone } from '@/lib/phone'
import { zonedTimeToUtcISO } from '@/lib/google-calendar'
import { smsEnabledFor } from '@/lib/send-sms'
import { sendEmail } from '@/lib/resend-client'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateBookingCode() {
  const bytes = crypto.randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length]
  }
  return code
}

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

// GET /api/book/:stylistId -> public info the booking page needs.
export async function GET(_req, { params }) {
  const { stylistId } = await params
  if (!UUID_RE.test(String(stylistId))) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  const supabaseAdmin = getSupabaseAdmin()
  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('id', stylistId).maybeSingle()
  if (!stylist) return Response.json({ error: 'Not found' }, { status: 404 })

  const { data: biz } = await supabaseAdmin
    .from('business_settings').select('*').eq('stylist_id', stylistId).maybeSingle()

  return Response.json({
    business_name: biz?.business_name || stylist.name || '',
    address: biz?.address || '',
    contact_phone: biz?.contact_phone || '',
    services: Array.isArray(biz?.services)
      ? biz.services.map(s => (typeof s === 'string' ? s : { name: s?.name }))
      : [],
    chat_enabled: isWebChatEnabled(stylist),
    can_text: !!smsEnabledFor(stylist),
  })
}

// POST /api/book/:stylistId -> the "Quick form" request.
export async function POST(req, { params }) {
  const { stylistId } = await params
  if (!UUID_RE.test(String(stylistId))) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  let body
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  const name = String(body.name || '').trim().slice(0, 100)
  const service = String(body.service || '').trim().slice(0, 100)
  const message = String(body.message || '').trim().slice(0, 1000)
  const date = String(body.date || '').trim()
  const time = String(body.time || '').trim()
  const duration = Math.min(Math.max(Number(body.duration) || 60, 15), 600)

  const phone = normalizeUsPhone(body.phone)
  if (!phone) return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
  if (body.agreed !== true) {
    return Response.json({ error: 'Please confirm you agree to receive text messages.' }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return Response.json({ error: 'Please choose a preferred date and time.' }, { status: 400 })
  }

  const supabaseAdmin = getSupabaseAdmin()
  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('id', stylistId).maybeSingle()
  if (!stylist) return Response.json({ error: 'Not found' }, { status: 404 })

  const { data: biz } = await supabaseAdmin
    .from('business_settings').select('*').eq('stylist_id', stylistId).maybeSingle()
  const timeZone = biz?.timezone || 'America/New_York'

  let startISO, endISO
  try {
    startISO = zonedTimeToUtcISO(date, time, timeZone)
    endISO = new Date(new Date(startISO).getTime() + duration * 60000).toISOString()
  } catch {
    return Response.json({ error: 'That date/time looks invalid.' }, { status: 400 })
  }
  if (new Date(startISO).getTime() < Date.now() - 5 * 60000) {
    return Response.json({ error: 'Please choose a time in the future.' }, { status: 400 })
  }

  let clientId = null
  const { data: existing } = await supabaseAdmin
    .from('clients').select('id').eq('phone_number', phone).eq('stylist_id', stylistId).maybeSingle()
  if (existing) {
    clientId = existing.id
  } else {
    const { data: created } = await supabaseAdmin
      .from('clients')
      .insert({ stylist_id: stylistId, phone_number: phone, name: name || null, channel: 'web' })
      .select('id').single()
    clientId = created?.id || null
  }

  const { data: dup } = await supabaseAdmin
    .from('appointment_requests').select('id, notes')
    .eq('stylist_id', stylistId).eq('phone_number', phone)
    .eq('requested_start', startISO).eq('status', 'pending').maybeSingle()

  let bookingCode = ''
  if (dup) {
    const m = String(dup.notes || '').match(/\[Code:([A-Z0-9]{4,10})\]/i)
    bookingCode = m ? m[1].toUpperCase() : generateBookingCode()
  } else {
    bookingCode = generateBookingCode()
    const baseNote = message ? `Requested via form: ${date} ${time}. ${message}` : `Requested via form: ${date} ${time}`
    const noteWithCode = `${baseNote} [Code:${bookingCode}]`

    const { error: insertError } = await supabaseAdmin.from('appointment_requests').insert({
      stylist_id: stylistId,
      client_id: clientId,
      phone_number: phone,
      service_type: service || null,
      requested_start: startISO,
      requested_end: endISO,
      notes: noteWithCode,
      status: 'pending',
      source: 'form',
      sms_consent: true,
    })
    if (insertError) {
      console.error('Booking form insert failed:', insertError)
      return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
    }

    if (stylist.email) {
      try {
        await sendEmail({
          to: stylist.email,
          subject: `New booking request from ${name || phone}`,
          html: `<p>You have a new request from your booking page.</p>
            <p><strong>Name:</strong> ${escapeHtml(name || 'Not provided')}<br/>
            <strong>Phone:</strong> ${escapeHtml(phone)}<br/>
            <strong>Service:</strong> ${escapeHtml(service || 'Not specified')}<br/>
            <strong>Booking code:</strong> ${escapeHtml(bookingCode)}<br/>
            <strong>Requested time:</strong> ${escapeHtml(date)} ${escapeHtml(time)} (${escapeHtml(timeZone)})<br/>
            <strong>Note:</strong> ${escapeHtml(message || '—')}</p>
            <p><a href="${process.env.NEXT_PUBLIC_APP_URL}/settings">Review and confirm in your dashboard</a></p>`,
        })
      } catch (err) {
        console.error('Owner notification email failed:', err)
      }
    }
  }

  return Response.json({ ok: true, bookingCode })
}

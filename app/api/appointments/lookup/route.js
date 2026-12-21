import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeBookingCode, extractBookingCode, codesMatch } from '@/lib/booking-code'
import { getDepositSettings, publicDeposit } from '@/lib/deposit'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function tooMany(rl, message) {
  return Response.json({ error: message }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } })
}

export async function POST(req) {
  try {
    const { stylistId, phone, bookingCode } = await req.json()
    if (!UUID_RE.test(String(stylistId || ''))) {
      return Response.json({ error: 'Invalid booking link.' }, { status: 400 })
    }

    const normalized = normalizeUsPhone(phone)
    if (!normalized) {
      return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
    }

    const inputCode = normalizeBookingCode(bookingCode)
    if (!/^[A-Z0-9]{4,10}$/.test(inputCode)) {
      return Response.json({ error: 'Please enter your booking code.' }, { status: 400 })
    }

    // Two limits: per visitor, and per phone number so that guessing codes for
    // one victim cannot be spread across many IP addresses.
    const ip = getClientIp(req)
    const byIp = await checkRateLimit({ key: `lookup:ip:${ip}:${stylistId}`, max: 8, windowMs: 60_000 })
    if (!byIp.allowed) return tooMany(byIp, 'Too many lookup attempts. Please wait a minute and try again.')
    const byPhone = await checkRateLimit({ key: `lookup:phone:${stylistId}:${normalized}`, max: 10, windowMs: 60_000 })
    if (!byPhone.allowed) return tooMany(byPhone, 'Too many lookup attempts. Please wait a minute and try again.')

    const supabaseAdmin = getSupabaseAdmin()
    const { data: requests, error } = await supabaseAdmin
      .from('appointment_requests')
      .select('*')
      .eq('stylist_id', stylistId)
      .eq('phone_number', normalized)
      .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
      .order('requested_start', { ascending: true })

    if (error) throw error

    const [{ data: biz }, { data: stylistRow }] = await Promise.all([
      supabaseAdmin.from('business_settings').select('*').eq('stylist_id', stylistId).maybeSingle(),
      supabaseAdmin.from('stylists').select('name').eq('id', stylistId).maybeSingle(),
    ])
    const depSettings = getDepositSettings(biz)

    // Phone alone is not enough: only rows whose booking code matches come back,
    // and only the fields the customer needs (never notes or the code itself).
    const appointments = (requests || [])
      .filter((row) => codesMatch(extractBookingCode(row), inputCode))
      .map((row) => {
        const item = {
          id: row.id,
          service_type: row.service_type,
          requested_start: row.requested_start,
          requested_end: row.requested_end,
          status: row.status,
        }
        if (row.status === 'awaiting_deposit') {
          item.deposit = {
            ...publicDeposit({
              requestId: row.id, bookingCode: inputCode, salonName: biz?.business_name || stylistRow?.name || '',
              mode: row.deposit_mode || depSettings.mode, amountCents: row.deposit_amount_cents,
              percent: depSettings.percent, refundHours: depSettings.refundHours, consentedAt: row.deposit_consented_at,
            }),
            // The salon's payment page is only handed out once the customer has agreed.
            link: row.deposit_consented_at ? depSettings.link || null : null,
          }
        }
        return item
      })

    return Response.json({
      appointments,
      salon: {
        name: biz?.business_name || 'Shop',
        phone: biz?.contact_phone || '',
        timezone: biz?.timezone || 'America/New_York',
      },
    })
  } catch (err) {
    console.error('Lookup appointment error:', err)
    return Response.json({ error: 'Failed to look up bookings.' }, { status: 500 })
  }
}

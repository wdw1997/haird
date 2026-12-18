import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeBookingCode, extractBookingCode, codesMatch } from '@/lib/booking-code'
import { getDepositSettings, buildRuleText } from '@/lib/deposit'
import { writeAudit, purgeExpiredAuditIps } from '@/lib/audit-log'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The customer ticked the authorization box. Only now is the salon's payment page
// handed out, and the exact wording that was agreed to is saved as evidence.
export async function POST(req, { params }) {
  const { stylistId } = await params
  let body
  try { body = await req.json() } catch { return Response.json({ error: 'Invalid request' }, { status: 400 }) }

  const requestId = String(body.requestId || '')
  const phone = normalizeUsPhone(body.phone)
  const inputCode = normalizeBookingCode(body.bookingCode)
  const checkbox = String(body.checkbox || '')
  if (!UUID_RE.test(stylistId) || !UUID_RE.test(requestId) || !phone || !inputCode || body.agreed !== true) {
    return Response.json({ error: 'Please tick the box to agree before continuing.' }, { status: 400 })
  }

  const ip = getClientIp(req)
  const byIp = await checkRateLimit({ key: `deposit:ip:${ip}:${stylistId}`, max: 10, windowMs: 60_000 })
  const byPhone = await checkRateLimit({ key: `deposit:phone:${stylistId}:${phone}`, max: 10, windowMs: 60_000 })
  if (!byIp.allowed || !byPhone.allowed) {
    return Response.json({ error: 'Too many attempts. Please wait a minute and try again.' }, { status: 429 })
  }

  const supabaseAdmin = getSupabaseAdmin()
  const { data: row, error: rowError } = await supabaseAdmin
    .from('appointment_requests').select('*').eq('id', requestId).eq('stylist_id', stylistId).maybeSingle()
  if (rowError) {
    console.error('[deposit-consent] lookup failed:', rowError)
    return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 503 })
  }
  if (!row || row.phone_number !== phone || !codesMatch(extractBookingCode(row), inputCode)) {
    return Response.json({ error: 'We could not verify this booking.' }, { status: 403 })
  }
  if (row.status !== 'awaiting_deposit') {
    return Response.json({ error: 'This booking does not need this step any more.' }, { status: 409 })
  }

  const [{ data: biz }, { data: stylist }] = await Promise.all([
    supabaseAdmin.from('business_settings').select('*').eq('stylist_id', stylistId).maybeSingle(),
    supabaseAdmin.from('stylists').select('name').eq('id', stylistId).maybeSingle(),
  ])
  const settings = getDepositSettings(biz)
  if (!settings.link) {
    return Response.json({ error: 'The salon has not finished setting up its payment page yet. Please contact the salon.' }, { status: 409 })
  }
  if (row.deposit_mode && row.deposit_mode !== settings.mode) {
    return Response.json({ error: 'The salon changed its rules. Please contact the salon.' }, { status: 409 })
  }

  const text = buildRuleText({
    mode: settings.mode,
    salonName: biz?.business_name || stylist?.name || '',
    amountCents: row.deposit_amount_cents,
    percent: settings.percent,
    refundHours: settings.refundHours,
  })
  // The wording on the customer's screen must be exactly what we record.
  if (checkbox !== text.checkbox) {
    return Response.json({ error: 'The rules were just updated. Please reload this page and read them again.' }, { status: 409 })
  }

  let consentedAt = row.deposit_consented_at
  if (!consentedAt) {
    consentedAt = new Date().toISOString()
    try {
      await writeAudit(supabaseAdmin, req, {
        stylistId, requestId, eventType: 'customer_consent', actor: 'customer', phone,
        details: {
          mode: settings.mode,
          salon_name: biz?.business_name || stylist?.name || '',
          amount_cents: row.deposit_amount_cents,
          percent: settings.percent,
          refund_hours: settings.refundHours,
          summary_text: text.summary,
          checkbox_text: text.checkbox,
          appointment_start: row.requested_start,
          service: row.service_type,
        },
      })
    } catch (err) {
      // No evidence, no payment page: the record is the whole point of the checkbox.
      console.error('[deposit-consent]', err)
      return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 503 })
    }
    await supabaseAdmin.from('appointment_requests').update({ deposit_consented_at: consentedAt }).eq('id', requestId)
    await purgeExpiredAuditIps(supabaseAdmin)
  }

  return Response.json({ ok: true, link: settings.link, consented_at: consentedAt })
}

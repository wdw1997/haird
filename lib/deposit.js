// No-show protection: a deposit or a card on file, decided by the salon.
//
// Veloceia never receives, holds or charges money and never sees card numbers. The
// customer pays / saves a card on the SALON's own payment page; this file only
// decides WHEN protection applies and builds the fixed wording the customer agrees to.
// Rules are objective and come from stored data, never from AI judgement.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

export function isHttpsLink(value) {
  const link = String(value || '').trim()
  return /^https:\/\/\S+$/i.test(link) && link.length <= 500
}

export function getDepositSettings(biz) {
  const link = String(biz?.deposit_payment_link || '').trim()
  const linkOk = isHttpsLink(link)
  return {
    enabled: !!biz?.deposit_enabled && linkOk,
    mode: biz?.deposit_mode === 'card_on_file' ? 'card_on_file' : 'prepay',
    link: linkOk ? link : '',
    percent: clamp(Math.round(Number(biz?.deposit_percent) || 30), 20, 50),
    refundHours: clamp(Math.round(Number(biz?.deposit_refund_hours) || 24), 1, 168),
    triggers: {
      noShow: biz?.deposit_trigger_no_show !== false,
      noShowThreshold: clamp(Math.floor(Number(biz?.deposit_no_show_threshold) || 1), 1, 10),
      newClient: !!biz?.deposit_trigger_new_client,
      longService: !!biz?.deposit_trigger_long_service,
      longServiceMinutes: clamp(Math.floor(Number(biz?.deposit_long_service_minutes) || 90), 30, 600),
      weekend: !!biz?.deposit_trigger_weekend,
    },
  }
}

async function countRows(supabaseAdmin, stylistId, phone, statuses) {
  const { count, error } = await supabaseAdmin
    .from('appointment_requests')
    .select('id', { count: 'exact', head: true })
    .eq('stylist_id', stylistId)
    .eq('phone_number', phone)
    .in('status', statuses)
  if (error) { console.error('Deposit rule lookup failed:', error); return null }
  return count || 0
}

// Friday, Saturday or Sunday in the SALON's time zone.
export function isWeekendInZone(startISO, timeZone) {
  try {
    const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date(startISO))
    return ['Fri', 'Sat', 'Sun'].includes(day)
  } catch {
    return false
  }
}

export function servicePriceCents(biz, serviceLabel) {
  const label = String(serviceLabel || '').toLowerCase()
  if (!label) return null
  let total = 0
  let matched = false
  for (const s of Array.isArray(biz?.services) ? biz.services : []) {
    if (!s || typeof s !== 'object' || !s.name) continue
    if (!label.includes(String(s.name).toLowerCase())) continue
    const price = Number(s.price)
    if (Number.isFinite(price) && price > 0) { total += Math.round(price * 100); matched = true }
  }
  return matched ? total : null
}

export function depositAmountCents(percent, priceCents) {
  if (!priceCents) return null
  const cents = Math.round((priceCents * percent) / 100)
  return cents > 0 ? cents : null
}

export function formatCents(cents) {
  const dollars = cents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
}

// Decides whether this booking needs protection. Every trigger reads stored facts
// (history in our own database, service length, weekday); the AI is never asked.
// Returns the internal reasons too, so the salon can see WHY. They are never shown
// to the customer.
export async function evaluateDeposit({ supabaseAdmin, stylistId, biz, phone, service, startISO, durationMin, timeZone }) {
  const settings = getDepositSettings(biz)
  if (!settings.enabled) return { required: false }

  const reasons = []
  const t = settings.triggers

  if (t.noShow && phone) {
    const noShows = await countRows(supabaseAdmin, stylistId, phone, ['no_show'])
    if (noShows !== null && noShows >= t.noShowThreshold) reasons.push('no_show')
  }
  if (t.newClient && phone) {
    const visits = await countRows(supabaseAdmin, stylistId, phone, ['confirmed', 'no_show'])
    if (visits === 0) reasons.push('new_client')
  }
  if (t.longService && Number(durationMin) >= t.longServiceMinutes) reasons.push('long_service')
  if (t.weekend && startISO && isWeekendInZone(startISO, timeZone || 'America/New_York')) reasons.push('weekend')

  if (!reasons.length) return { required: false }

  const amountCents = depositAmountCents(settings.percent, servicePriceCents(biz, service))
  return {
    required: true,
    reasons,
    reasonText: reasons.join(','),
    mode: settings.mode,
    percent: settings.percent,
    refundHours: settings.refundHours,
    amountCents,
  }
}

export const DEPOSIT_REASON_LABELS = {
  no_show: 'previous no-show',
  new_client: 'new client',
  long_service: 'long service',
  weekend: 'weekend',
}

// Fixed wording. The AI never writes or paraphrases any of this: money terms must
// be identical every time and always stated together with the conditions.
export function buildRuleText({ mode, salonName, amountCents, percent, refundHours }) {
  const salon = String(salonName || '').trim() || 'the salon'
  const amount = amountCents
    ? `${formatCents(amountCents)} (${percent}% of the service price)`
    : `${percent}% of the service price`
  const upTo = `up to ${amount}`

  if (mode === 'card_on_file') {
    return {
      title: 'A card on file is needed to hold this time',
      summary: `Nothing is charged today. Your card is saved with ${salon}'s own payment provider, not with Veloceia. If you cancel less than ${refundHours} hours before your appointment or do not show up, ${salon} may charge ${upTo}. Veloceia does not receive, hold or charge this payment.`,
      checkbox: `I authorize ${salon} to save my payment method with its payment provider and to charge ${upTo} if I cancel less than ${refundHours} hours before my appointment or do not show up.`,
      button: 'Agree and add my card',
    }
  }
  return {
    title: 'A deposit is needed to hold this time',
    summary: `The deposit is ${amount}. You pay it directly to ${salon}, not to Veloceia, and it is deducted from your total at your visit. If you cancel at least ${refundHours} hours before your appointment, ${salon} will refund it. Veloceia does not receive or hold this payment.`,
    checkbox: `I agree to pay a deposit of ${amount} directly to ${salon}. I understand it is deducted from my total and is refundable only if I cancel at least ${refundHours} hours before my appointment.`,
    button: 'Agree and pay deposit',
  }
}

// What the customer's browser receives. NEVER includes the payment link: that is only
// handed out by the consent endpoint, after the customer ticked the box.
export function publicDeposit({ requestId, bookingCode, salonName, mode, amountCents, percent, refundHours, consentedAt = null }) {
  const text = buildRuleText({ mode, salonName, amountCents, percent, refundHours })
  return {
    request_id: requestId,
    booking_code: bookingCode,
    mode,
    amount_cents: amountCents || null,
    percent,
    refund_hours: refundHours,
    title: text.title,
    summary: text.summary,
    checkbox: text.checkbox,
    button: text.button,
    consented_at: consentedAt,
  }
}

export const OWNER_AGREEMENT_TEXT =
  'I understand that: (1) deposits and card-on-file charges are agreements between my clients and me, and Veloceia does not receive, hold, charge or refund any money and never sees card numbers; ' +
  '(2) I alone decide whether to keep, charge, refund or waive each amount, and I am responsible for complying with the laws that apply to my business and for the amounts I choose; ' +
  '(3) I am responsible for any chargebacks, bank fees and refund claims on payments I collect; ' +
  '(4) my payment page must show my clients the same authorization wording; and ' +
  '(5) Veloceia only provides the booking interface and keeps a record of what clients agreed to.'

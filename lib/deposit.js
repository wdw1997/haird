
// No-show protection: a deposit or a card on file, decided by the salon.
//
// Veloceia never receives, holds or charges money and never sees card numbers.
// The customer pays or saves a card on the SALON's own payment page.
// This file only decides WHEN protection applies and builds fixed wording.
//
// Rules are objective and come from stored data, never from AI judgement.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

function safeNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function isHttpsLink(value) {
  const link = String(value || '').trim()

  if (!link || link.length > 500) return false

  try {
    const url = new URL(link)

    return (
      url.protocol === 'https:' &&
      !!url.hostname &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

export function getDepositSettings(biz) {
  const link = String(biz?.deposit_payment_link || '').trim()
  const linkOk = isHttpsLink(link)

  return {
    enabled: !!biz?.deposit_enabled && linkOk,

    mode:
      biz?.deposit_mode === 'card_on_file'
        ? 'card_on_file'
        : 'prepay',

    link: linkOk ? link : '',

    percent: clamp(
      Math.round(safeNumber(biz?.deposit_percent, 30) || 30),
      20,
      50
    ),

    refundHours: clamp(
      Math.round(safeNumber(biz?.deposit_refund_hours, 24) || 24),
      1,
      168
    ),

    triggers: {
      noShow: biz?.deposit_trigger_no_show !== false,

      noShowThreshold: clamp(
        Math.floor(
          safeNumber(biz?.deposit_no_show_threshold, 1) || 1
        ),
        1,
        10
      ),

      newClient: !!biz?.deposit_trigger_new_client,

      longService: !!biz?.deposit_trigger_long_service,

      longServiceMinutes: clamp(
        Math.floor(
          safeNumber(biz?.deposit_long_service_minutes, 90) || 90
        ),
        30,
        600
      ),

      weekend: !!biz?.deposit_trigger_weekend,
    },
  }
}

async function countRows(
  supabaseAdmin,
  stylistId,
  phone,
  statuses
) {
  if (!supabaseAdmin || !stylistId || !phone) return null

  const { count, error } = await supabaseAdmin
    .from('appointment_requests')
    .select('id', { count: 'exact', head: true })
    .eq('stylist_id', stylistId)
    .eq('phone_number', phone)
    .in('status', statuses)

  if (error) {
    console.error('Deposit rule lookup failed:', error.message)
    return null
  }

  return count || 0
}

// Friday, Saturday or Sunday in the SALON's time zone.
export function isWeekendInZone(startISO, timeZone) {
  try {
    const date = new Date(startISO)

    if (Number.isNaN(date.getTime())) return false

    const day = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
    }).format(date)

    return ['Fri', 'Sat', 'Sun'].includes(day)
  } catch {
    return false
  }
}

export function servicePriceCents(biz, serviceLabel) {
  const label = String(serviceLabel || '').trim().toLowerCase()

  if (!label) return null

  let total = 0
  let matched = false

  for (const service of Array.isArray(biz?.services)
    ? biz.services
    : []) {
    if (!service || typeof service !== 'object' || !service.name) {
      continue
    }

    const name = String(service.name).trim().toLowerCase()

    if (!name || !label.includes(name)) continue

    const price = Number(service.price)

    if (Number.isFinite(price) && price > 0) {
      total += Math.round(price * 100)
      matched = true
    }
  }

  return matched && total > 0 ? total : null
}

export function depositAmountCents(percent, priceCents) {
  const price = Number(priceCents)
  const rate = Number(percent)

  if (
    !Number.isFinite(price) ||
    !Number.isFinite(rate) ||
    price <= 0 ||
    rate <= 0
  ) {
    return null
  }

  const cents = Math.round((price * rate) / 100)

  return cents > 0 ? cents : null
}

export function formatCents(cents) {
  const amount = Number(cents)

  if (!Number.isFinite(amount) || amount < 0) {
    return '$0.00'
  }

  const dollars = amount / 100

  return Number.isInteger(dollars)
    ? `$${dollars}`
    : `$${dollars.toFixed(2)}`
}

// Decides whether this booking needs protection.
// Every trigger reads stored facts.
// The AI is never asked to decide.
// Internal reasons are never shown directly to the customer.

export async function evaluateDeposit({
  supabaseAdmin,
  stylistId,
  biz,
  phone,
  service,
  startISO,
  durationMin,
  timeZone,
}) {
  const settings = getDepositSettings(biz)

  if (!settings.enabled) {
    return { required: false }
  }

  const reasons = []
  const triggers = settings.triggers

  // Previous no-show history.
  if (triggers.noShow && phone) {
    const noShows = await countRows(
      supabaseAdmin,
      stylistId,
      phone,
      ['no_show']
    )

    if (
      noShows !== null &&
      noShows >= triggers.noShowThreshold
    ) {
      reasons.push('no_show')
    }
  }

  // New client history.
  if (triggers.newClient && phone) {
    const visits = await countRows(
      supabaseAdmin,
      stylistId,
      phone,
      ['confirmed', 'no_show']
    )

    if (visits === 0) {
      reasons.push('new_client')
    }
  }

  // Long service.
  if (
    triggers.longService &&
    Number(durationMin) >= triggers.longServiceMinutes
  ) {
    reasons.push('long_service')
  }

  // Weekend booking in salon timezone.
  if (
    triggers.weekend &&
    startISO &&
    isWeekendInZone(
      startISO,
      timeZone || 'America/New_York'
    )
  ) {
    reasons.push('weekend')
  }

  if (!reasons.length) {
    return { required: false }
  }

  const amountCents = depositAmountCents(
    settings.percent,
    servicePriceCents(biz, service)
  )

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

// Fixed wording.
// The AI must never write or paraphrase these money terms.

export function buildRuleText({
  mode,
  salonName,
  amountCents,
  percent,
  refundHours,
}) {
  const salon =
    String(salonName || '').trim() || 'the salon'

  const safePercent = clamp(
    Math.round(safeNumber(percent, 30)),
    20,
    50
  )

  const safeRefundHours = clamp(
    Math.round(safeNumber(refundHours, 24)),
    1,
    168
  )

  const amount =
    Number.isFinite(Number(amountCents)) &&
    Number(amountCents) > 0
      ? `${formatCents(amountCents)} (${safePercent}% of the service price)`
      : `${safePercent}% of the service price`

  const upTo = `up to ${amount}`

  if (mode === 'card_on_file') {
    return {
      title: 'A card on file is needed to hold this time',

      summary:
        `Nothing is charged today. Your card is saved with ${salon}'s own payment provider, not with Veloceia. ` +
        `If you cancel less than ${safeRefundHours} hours before your appointment or do not show up, ` +
        `${salon} may charge ${upTo}. Veloceia does not receive, hold or charge this payment.`,

      checkbox:
        `I authorize ${salon} to save my payment method with its payment provider ` +
        `and to charge ${upTo} if I cancel less than ${safeRefundHours} hours before my appointment or do not show up.`,

      button: 'Agree and add my card',
    }
  }

  return {
    title: 'A deposit is needed to hold this time',

    summary:
      `The deposit is ${amount}. You pay it directly to ${salon}, not to Veloceia, ` +
      `and it is deducted from your total at your visit. ` +
      `If you cancel at least ${safeRefundHours} hours before your appointment, ` +
      `${salon} will refund it. Veloceia does not receive or hold this payment.`,

    checkbox:
      `I agree to pay a deposit of ${amount} directly to ${salon}. ` +
      `I understand it is deducted from my total and is refundable only if I cancel ` +
      `at least ${safeRefundHours} hours before my appointment.`,

    button: 'Agree and pay deposit',
  }
}

// What the customer's browser receives.
// NEVER includes the payment link.
// The link is only handed out by the consent endpoint
// after the customer has explicitly consented.

export function publicDeposit({
  requestId,
  bookingCode,
  salonName,
  mode,
  amountCents,
  percent,
  refundHours,
  consentedAt = null,
}) {
  const text = buildRuleText({
    mode,
    salonName,
    amountCents,
    percent,
    refundHours,
  })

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
  'I understand that: ' +
  '(1) deposits and card-on-file charges are agreements between my clients and me, ' +
  'and Veloceia does not receive, hold, charge or refund any money and never sees card numbers; ' +
  '(2) I alone decide whether to keep, charge, refund or waive each amount, ' +
  'and I am responsible for complying with the laws that apply to my business and for the amounts I choose; ' +
  '(3) I am responsible for any chargebacks, bank fees and refund claims on payments I collect; ' +
  '(4) my payment page must show my clients the same authorization wording; ' +
  '(5) Veloceia only provides the booking interface and keeps a record of what clients agreed to.'

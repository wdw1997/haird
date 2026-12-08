import { sendEmail } from './resend-client'

// Three metered features. Everything is deducted by the database function
// consume_quota() in ONE atomic statement, so parallel requests can never push
// usage past the limit, and nothing is deducted after a trial has ended.
//   'chat'        AI chat replies (booking-page chat + owner Demo Chat)
//   'voice'       voice-memo formula recognition
//   'confirm_sms' booking-confirmation texts
export const QUOTA_LABELS = { chat: 'AI chat', voice: 'voice recognition', confirm_sms: 'confirmation texts' }

const FIELDS = {
  chat: ['chat_used', 'chat_limit', 'bonus_chat'],
  voice: ['voice_used', 'voice_limit', 'bonus_voice'],
  confirm_sms: ['confirm_sms_used', 'confirm_sms_limit', 'bonus_confirm_sms'],
}

export function isPaid(stylist) {
  return stylist?.plan_type === 'pro' || stylist?.plan_type === 'team'
}

export function isTrialExpired(stylist) {
  if (isPaid(stylist)) return false
  const end = stylist?.trial_ends_at ? new Date(stylist.trial_ends_at).getTime() : 0
  return !(end > Date.now())
}

export function getEffectiveLimit(stylist, kind) {
  const [, limit, bonus] = FIELDS[kind]
  return (stylist?.[limit] || 0) + (stylist?.[bonus] || 0)
}

export function getUsed(stylist, kind) {
  return stylist?.[FIELDS[kind][0]] || 0
}

// Cheap pre-check on an already-loaded stylist row, used to skip an expensive
// AI call when the answer is clearly "no". NOT the enforcement — consumeQuota is.
export function isQuotaExceeded(stylist, kind) {
  return isTrialExpired(stylist) || getUsed(stylist, kind) >= getEffectiveLimit(stylist, kind)
}

export function quotaReason(stylist, kind) {
  if (isTrialExpired(stylist)) return 'trial_expired'
  return getUsed(stylist, kind) >= getEffectiveLimit(stylist, kind) ? 'limit_reached' : 'ok'
}

// Owner-facing message for a denied deduction.
export function quotaMessage(reason, kind) {
  if (reason === 'trial_expired') {
    return 'Your free trial has ended. Upgrade to a paid plan to keep using this.'
  }
  return `You've used all your ${QUOTA_LABELS[kind] || 'allowance'} for now. Buy a top-up pack or upgrade your plan to continue.`
}

// Deduct `amount` atomically. Returns { ok, reason, used, total }.
// reason: ok | limit_reached | trial_expired | not_found | bad_kind | error
// Fails CLOSED: if the database call itself fails, nothing is allowed through.
export async function consumeQuota(supabaseAdmin, stylist, kind, amount = 1) {
  const { data, error } = await supabaseAdmin.rpc('consume_quota', {
    p_stylist: stylist.id, p_kind: kind, p_amount: amount,
  })
  const row = Array.isArray(data) ? data[0] : data
  if (error || !row) {
    console.error('consume_quota failed:', error?.message || 'no result')
    return { ok: false, reason: 'error', used: 0, total: 0 }
  }
  if (row.ok && row.notify) {
    // Never let an email problem break the request.
    notifyQuota(stylist, kind, row.notify).catch(err => console.error('quota email failed:', err))
  }
  return { ok: !!row.ok, reason: row.reason, used: row.used, total: row.total }
}

// Give units back (the AI/SMS call failed after we deducted). Best effort.
export async function refundQuota(supabaseAdmin, stylist, kind, amount = 1) {
  const { error } = await supabaseAdmin.rpc('refund_quota', { p_stylist: stylist.id, p_kind: kind, p_amount: amount })
  if (error) console.error('refund_quota failed:', error.message)
}

// level: '80' | '100'. The database already guarantees this fires once per cycle.
async function notifyQuota(stylist, kind, level) {
  const to = stylist.email || stylist.contact_email
  if (!to) return
  const label = QUOTA_LABELS[kind]
  const app = process.env.NEXT_PUBLIC_APP_URL || ''
  const hi = `<p>Hi ${stylist.name || ''},</p>`
  const link = `<p><a href="${app}">Open your dashboard</a></p>`
  if (level === '100') {
    await sendEmail({
      to, subject: `Your ${label} allowance has run out`,
      html: `${hi}<p>You've used all of your <strong>${label}</strong>, so this feature is paused. Buy a top-up pack or upgrade your plan to turn it back on.</p>${link}`,
    })
  } else {
    await sendEmail({
      to, subject: `You've used 80% of your ${label}`,
      html: `${hi}<p>You've used over 80% of your <strong>${label}</strong>. Consider a top-up pack or an upgrade to avoid an interruption.</p>${link}`,
    })
  }
}

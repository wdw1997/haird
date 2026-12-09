// Turns a stylists row into what the dashboard shows: three usage meters, trial
// days left, and which banner (if any) to display. Pure function — no network.
// Safe to import from browser pages.

const METERS = [
  { kind: 'chat', icon: '💬', label: 'AI chat replies', unit: 'messages',
    used: 'chat_used', limit: 'chat_limit', bonus: 'bonus_chat', legacy: { used: 'sms_used', limit: 'sms_limit', bonus: 'bonus_sms' } },
  { kind: 'voice', icon: '🎙️', label: 'Voice formula recognition', unit: 'recordings',
    used: 'voice_used', limit: 'voice_limit', bonus: 'bonus_voice', legacy: { used: 'voice_used', limit: 'voice_limit', bonus: 'bonus_voice' } },
  { kind: 'confirm_sms', icon: '📲', label: 'Booking confirmation texts', unit: 'texts',
    used: 'confirm_sms_used', limit: 'confirm_sms_limit', bonus: 'bonus_confirm_sms', legacy: null },
]

export const isPaidPlan = (stylist) => stylist?.plan_type === 'pro' || stylist?.plan_type === 'team'

export function computeUsage(stylist, now = Date.now()) {
  // The stylists row is still being fetched: show nothing (no banners, no meters) instead of a
  // flash of "limit reached" caused by every limit reading as 0.
  if (!stylist) {
    return {
      loading: true, migrated: true, paid: false, trialActive: false, trialExpired: false,
      trialDaysLeft: null, unlocked: false, canTopUp: false, meters: [], full: [], near: [], state: 'ok',
    }
  }
  // quota_v2 is set by the database migration. Before it has run, fall back to the
  // old counters so the page still works instead of showing zeros.
  const migrated = stylist?.quota_v2 != null
  const paid = isPaidPlan(stylist)
  const trialEnds = stylist?.trial_ends_at ? new Date(stylist.trial_ends_at).getTime() : null
  const trialActive = migrated && !paid && trialEnds !== null && trialEnds > now
  const trialExpired = migrated && !paid && !trialActive
  const trialDaysLeft = trialActive ? Math.max(1, Math.ceil((trialEnds - now) / 86400000)) : null

  const meters = METERS
    .filter(m => migrated || m.legacy)
    .map(m => {
      const f = migrated ? m : m.legacy
      const used = Number(stylist?.[f.used]) || 0
      const bonus = Number(stylist?.[f.bonus]) || 0
      const base = Number(stylist?.[f.limit]) || 0
      const limit = base + bonus
      const percent = limit > 0 ? (used / limit) * 100 : 100
      return {
        kind: m.kind, icon: m.icon, label: m.label, unit: m.unit,
        used, limit, bonus, percent,
        remaining: Math.max(0, limit - used),
        level: percent >= 100 ? 'full' : percent >= 80 ? 'warn' : 'ok',
      }
    })

  const full = meters.filter(m => m.level === 'full')
  const near = meters.filter(m => m.level === 'warn')
  const state = trialExpired ? 'trial_expired' : full.length ? 'exhausted' : near.length ? 'near' : 'ok'

  return {
    migrated, paid, trialActive, trialExpired, trialDaysLeft,
    unlocked: !!stylist?.unlocked_at,
    // A top-up pack only helps an account that can still use its allowance.
    canTopUp: paid || trialActive || !migrated,
    meters, full, near, state,
  }
}

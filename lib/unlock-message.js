// Safe to import from browser pages (no server dependencies).
// Text shown to the owner after coming back from Google. '' = nothing to add.
export function unlockMessage(reason) {
  switch (reason) {
    case 'ok':
      return '🎉 Bonus unlocked: 400 AI chat messages, 50 voice recordings and 30 confirmation texts.'
    case 'google_already_used':
      return 'This Google account has already unlocked another Veloceia account, so the bonus was not added again. Your calendar is connected.'
    case 'trial_expired':
      return 'Your free trial has ended, so the bonus could not be added. Upgrade to a paid plan to continue.'
    case 'profile_incomplete':
      return 'Your calendar is connected. Finish your business details (name and at least one service), then reconnect Google to unlock the bonus.'
    case 'no_identity':
    case 'error':
      return "Your calendar is connected, but we couldn't verify your Google account for the bonus. Reconnect to try again."
    default:
      return ''   // already_unlocked, paid_plan, or no unlock param at all
  }
}

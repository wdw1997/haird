import { isQuotaExceeded } from './quota'

// The public AI chat runs on the salon's AI-chat allowance (the same one the
// owner's Demo Chat uses), so it is switched off when that allowance is used
// up or the free trial has ended. This is only the quick early check; the real
// limit is enforced atomically by consumeQuota() when a message is answered.
export function isWebChatEnabled(stylist) {
  return !isQuotaExceeded(stylist, 'chat')
}

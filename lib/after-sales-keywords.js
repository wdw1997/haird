// ============================================================================
// Batch 2 — after-sales intent keyword detection (read-only signal).
// ============================================================================
// Pure module: no imports, no I/O, no Supabase, no quota consumption, no
// package.json changes. It only CLASSIFIES text; it never creates a ticket
// (ticket creation stays in batch 1's POST /api/after-sales/submit, and must
// only run after the customer explicitly confirms — see needsConfirmation).
//
// Usage:
//   import { detectAfterSalesIntent } from '@/lib/after-sales-keywords'
//   const hint = detectAfterSalesIntent(userText, { direction: 'inbound' })
//   // { intent, confidence, matchedKeywords, needsConfirmation }
//
// Guarantees:
//   * null / undefined / non-string / empty input  -> none
//   * direction: 'outbound' (AI replies)          -> none  (customer text only)
//   * False-positive guard: normal booking/care phrases and praise phrases
//     never trigger unless explicit damage/complaint words are present.
// ============================================================================

// --- Result shape -----------------------------------------------------------
export const NONE_RESULT = Object.freeze({
  intent: 'none',
  confidence: 'none',
  matchedKeywords: [],
  needsConfirmation: false,
})

// --- Normal business / care phrases (never an after-sales signal by themselves)
// "book a toner", "price?" or "cancel" alone must NOT light up the after-sales
// hint. They only suppress the weakest tier (handoff) — an explicit damage
// word like "refund"/"uneven" still wins (see the priority rules below).
export const NORMAL_BUSINESS_PHRASES = [
  'book a toner', 'toner appointment', 'root touch up', 'gloss',
  'deep conditioning', 'hair mask', 'trim', 'maintenance',
  'how to keep', 'fade', 'price', 'cost', 'deposit', 'cancel', 'reschedule',
]

// --- Praise / sarcastic-praise phrases (block rework/handoff false positives)
// "I'm obsessed with how good you fixed my hair" contains the rework phrase
// "fix my hair" but is clearly praise — so praise suppresses rework/handoff.
// Explicit complaint words (refund, ruined, allergic...) still win.
export const PRAISE_PHRASES = ['obsessed', 'insane', 'crazy good', 'love it', 'in love with']

// --- Three intent tiers (case-insensitive, EN + CN) -------------------------
// Priority: complaint > rework > handoff. Confidence follows the tier.
export const COMPLAINT_KEYWORDS = [
  'refund', 'chargeback', 'dispute', 'terrible', 'horrible', 'ruined',
  'disaster', 'awful', 'unacceptable', 'scam', 'lawsuit', 'manager', 'owner',
  'burn', 'burned', 'scalp pain', 'allergic', 'chemical burn', 'breakage',
  'falling out',
  '投诉', '退钱', '退款', '差评', '毁了', '翻车', '灼伤', '过敏', '起疹子', '断发', '找老板',
]

export const REWORK_KEYWORDS = [
  'rework', 'fix my hair', 'fix the color', 'uneven', 'patchy', 'blotchy',
  'banding', 'brassy', 'too orange', 'too yellow', 'wrong shade', 'wrong tone',
  'too short', 'lopsided', 'crooked', 'miss a spot', 'redo',
  '返工', '重染', '改色', '调色', '不均', '色块', '发黄', '发橙', '剪歪', '一边长一边短', '漏剪',
]

export const HANDOFF_KEYWORDS = [
  'someone from the salon', 'call me', 'text me', 'speak to', 'talk to a human',
  'reach out to me',
  '联系我', '回电话', '转人工', '找店长',
]

const ASCII_WORD_RE = /^[a-z0-9]+$/

// Matcher cache: English single words use \b word boundaries ("burn" must not
// match "sunburn"), phrases and Chinese match as plain substrings.
function makeMatcher(keyword) {
  if (ASCII_WORD_RE.test(keyword)) {
    const re = new RegExp(`\\b${keyword}\\b`, 'i')
    return (text) => re.test(text)
  }
  return (text) => text.toLowerCase().includes(keyword.toLowerCase())
}

const MATCHERS = {
  complaint: COMPLAINT_KEYWORDS.map(makeMatcher),
  rework: REWORK_KEYWORDS.map(makeMatcher),
  handoff: HANDOFF_KEYWORDS.map(makeMatcher),
}

function normalize(text) {
  if (typeof text !== 'string') return ''
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

function collect(keywords, matchers, text) {
  const found = []
  matchers.forEach((match, i) => {
    if (match(text)) found.push(keywords[i])
  })
  return found
}

/**
 * Classify a customer message for after-sales intent.
 *
 * @param {unknown} text     the inbound customer message
 * @param {object}  [options]
 * @param {'inbound'|'outbound'} [options.direction='inbound']
 *        'outbound' (AI replies) is always ignored — this is customer text only.
 * @returns {{ intent: 'complaint'|'rework'|'handoff'|'none',
 *             confidence: 'high'|'medium'|'low'|'none',
 *             matchedKeywords: string[],
 *             needsConfirmation: boolean }}
 *   needsConfirmation is true whenever intent !== 'none': the frontend must ask
 *   the customer to confirm BEFORE calling the batch-1 submit API. This module
 *   never creates a ticket by itself.
 */
export function detectAfterSalesIntent(text, options = {}) {
  if (options?.direction === 'outbound') return { ...NONE_RESULT }

  const normalized = normalize(text)
  if (!normalized) return { ...NONE_RESULT }

  const complaintMatches = collect(COMPLAINT_KEYWORDS, MATCHERS.complaint, normalized)
  const reworkMatches = collect(REWORK_KEYWORDS, MATCHERS.rework, normalized)
  const handoffMatches = collect(HANDOFF_KEYWORDS, MATCHERS.handoff, normalized)

  const hasNormalBusiness = NORMAL_BUSINESS_PHRASES.some((p) => normalized.includes(p))
  const hasPraise = PRAISE_PHRASES.some((p) => normalized.includes(p))

  // Priority rules (false-positive guard first):
  // 1. Explicit complaint words always win — even next to praise or normal
  //    business words ("I loved it but now I want a refund" -> complaint).
  // 2. Rework words win over normal business words ("my toner appointment
  //    came out too orange" -> rework), but are suppressed by praise
  //    ("obsessed with how good you fixed my hair" -> none).
  // 3. Handoff only counts when the text is NOT ordinary booking/care talk
  //    ("call me to cancel" -> none) and has no praise ("call me crazy good"
  //    -> none).
  if (complaintMatches.length) {
    return {
      intent: 'complaint',
      confidence: 'high',
      matchedKeywords: [...complaintMatches, ...reworkMatches, ...handoffMatches],
      needsConfirmation: true,
    }
  }

  if (reworkMatches.length && !hasPraise) {
    return {
      intent: 'rework',
      confidence: 'medium',
      matchedKeywords: [...reworkMatches, ...handoffMatches],
      needsConfirmation: true,
    }
  }

  if (handoffMatches.length && !hasNormalBusiness && !hasPraise) {
    return {
      intent: 'handoff',
      confidence: 'low',
      matchedKeywords: handoffMatches,
      needsConfirmation: true,
    }
  }

  return { ...NONE_RESULT }
}

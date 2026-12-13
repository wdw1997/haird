import crypto from 'crypto'

// Booking codes are the second factor (next to the phone number) that lets a
// customer view or cancel a booking online. Until a dedicated column exists the
// code lives in appointment_requests.notes as "[Code:ABC123]".
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 32 chars, no 0/O/1/I; 256 % 32 === 0 so no modulo bias
const NOTE_TAG_RE = /\[Code:([A-Z0-9]{4,10})\]/i

export function generateBookingCode() {
  const bytes = crypto.randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) code += CODE_CHARS[bytes[i] % CODE_CHARS.length]
  return code
}

export function normalizeBookingCode(value) {
  return String(value || '').trim().toUpperCase()
}

// Works for the future booking_code column and for the legacy notes tag.
export function extractBookingCode(row) {
  if (row?.booking_code) return normalizeBookingCode(row.booking_code)
  const m = String(row?.notes || '').match(NOTE_TAG_RE)
  return m ? m[1].toUpperCase() : ''
}

export function withBookingCode(notes, code) {
  return `${notes} [Code:${code}]`
}

// Never copy the code into places other people can read (e.g. Google Calendar).
export function stripBookingCode(notes) {
  return String(notes || '').replace(/\s*\[Code:[A-Z0-9]{4,10}\]/gi, '').trim()
}

// Empty or missing codes never match.
export function codesMatch(stored, input) {
  const a = Buffer.from(normalizeBookingCode(stored))
  const b = Buffer.from(normalizeBookingCode(input))
  if (!a.length || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

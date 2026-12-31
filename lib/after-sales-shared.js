// Pure after-sales helpers shared by server routes AND client components.
// No Node builtins (crypto/Buffer), no process.env at module level — safe to
// bundle into the browser. Server-only helpers live in lib/after-sales.js,
// which re-exports everything here.

import { normalizeUsPhone } from './phone.js'

export const TICKET_TYPES = ['complaint', 'rework', 'service_quality', 'other']
export const TICKET_STATUSES = ['pending', 'in_progress', 'resolved', 'closed']
// 'ai_chat' is reserved for batch 2 (AI chat auto-detection); nothing writes it yet.
export const TICKET_SOURCES = ['web', 'page', 'ai_chat']

export const STATUS_LABELS = {
  pending: 'Pending',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
}

export const TYPE_LABELS = {
  complaint: 'Complaint',
  rework: 'Rework',
  service_quality: 'Service quality',
  other: 'Other',
}

// Forward-only status flow: pending -> in_progress -> resolved -> closed.
// A rework ticket is a normal ticket with a type — it never creates or
// reserves appointment time on its own (batch 2 may add that as a manual step).
export const ALLOWED_TRANSITIONS = {
  pending: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed'],
  closed: [],
}

export const MAX_PHOTOS = 5
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']

export const MAX_NAME_LEN = 100
export const MAX_SERVICE_LEN = 120
export const MAX_DESCRIPTION_LEN = 2000
export const MAX_NOTE_LEN = 2000
export const MAX_RESOLUTION_LEN = 2000
export const MAX_BOOKING_CODE_LEN = 10

const TICKET_NUMBER_RE = /^AS-[A-Z0-9]{4,10}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeTicketNumber(value) {
  return String(value || '').trim().toUpperCase()
}

export function isValidTicketNumber(value) {
  return TICKET_NUMBER_RE.test(normalizeTicketNumber(value))
}

export function isValidUuid(value) {
  return UUID_RE.test(String(value || ''))
}

export function isValidEmail(value) {
  const v = String(value || '').trim()
  return v.length <= 254 && EMAIL_RE.test(v)
}

export function isTicketType(value) {
  return TICKET_TYPES.includes(value)
}

export function isTicketStatus(value) {
  return TICKET_STATUSES.includes(value)
}

export function canTransition(from, to) {
  return isTicketStatus(from) && (ALLOWED_TRANSITIONS[from] || []).includes(to)
}

// Shape check for a customer submission, shared by the page and the API.
// Returns { ok: true, data } or { ok: false, error } with a user-facing message.
export function validateTicketSubmission(body) {
  const data = {
    stylistId: String(body?.stylistId || ''),
    idempotencyKey: String(body?.idempotencyKey || ''),
    name: String(body?.name || '').trim().slice(0, MAX_NAME_LEN),
    phone: String(body?.phone || '').trim(),
    email: String(body?.email || '').trim(),
    originalBookingCode: String(body?.originalBookingCode || '').trim().toUpperCase().slice(0, MAX_BOOKING_CODE_LEN),
    serviceItem: String(body?.serviceItem || '').trim().slice(0, MAX_SERVICE_LEN),
    ticketType: String(body?.ticketType || '').trim(),
    description: String(body?.description || '').trim().slice(0, MAX_DESCRIPTION_LEN),
  }

  if (!isValidUuid(data.stylistId)) return { ok: false, error: 'Invalid business link.' }
  if (!isValidUuid(data.idempotencyKey)) return { ok: false, error: 'Missing request identifier. Please refresh the page and try again.' }
  if (!data.name) return { ok: false, error: 'Please enter your name.' }
  if (!normalizeUsPhone(data.phone)) return { ok: false, error: 'Please enter a valid US phone number.' }
  if (data.email && !isValidEmail(data.email)) return { ok: false, error: 'Please enter a valid email address, or leave it empty.' }
  if (data.originalBookingCode && !/^[A-Z0-9]{4,10}$/.test(data.originalBookingCode)) {
    return { ok: false, error: 'The booking code should be 4-10 letters/numbers, if you have one.' }
  }
  if (!data.serviceItem) return { ok: false, error: 'Please tell us which service this is about.' }
  if (!isTicketType(data.ticketType)) return { ok: false, error: 'Please choose a request type.' }
  if (!data.description) return { ok: false, error: 'Please describe what happened.' }

  return { ok: true, data: { ...data, phone: normalizeUsPhone(data.phone), email: data.email || null } }
}

// Owner-side update check: only the fields a salon may change.
// Returns { ok: true, changes } or { ok: false, error }.
export function validateTicketUpdate(body, currentStatus) {
  const changes = {}
  if (body?.status !== undefined) {
    const status = String(body.status || '').trim()
    if (!isTicketStatus(status)) return { ok: false, error: 'Unknown status.' }
    if (!canTransition(currentStatus, status)) {
      return { ok: false, error: `Cannot move a ${STATUS_LABELS[currentStatus] || 'ticket'} request to "${status}".` }
    }
    changes.status = status
  }
  if (body?.ownerNote !== undefined) {
    changes.ownerNote = String(body.ownerNote || '').trim().slice(0, MAX_NOTE_LEN) || null
  }
  if (body?.resolution !== undefined) {
    changes.resolution = String(body.resolution || '').trim().slice(0, MAX_RESOLUTION_LEN) || null
  }
  return { ok: true, changes }
}

// The customer-facing view of a ticket. Never includes internal fields.
export function buildCustomerView(ticket) {
  return {
    ticket_number: ticket?.ticket_number || null,
    ticket_type: ticket?.ticket_type || null,
    service_item: ticket?.service_item || null,
    status: ticket?.status || null,
    status_label: STATUS_LABELS[ticket?.status] || String(ticket?.status || ''),
    description: ticket?.description || '',
    resolution: ticket?.resolution || null,
    created_at: ticket?.created_at || null,
    updated_at: ticket?.updated_at || null,
    attachment_count: Array.isArray(ticket?.attachments) ? ticket.attachments.length : 0,
  }
}

export function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]))
}

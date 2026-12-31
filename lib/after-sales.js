// Server-side after-sales helpers (batch 1).
// Re-exports the shared pure helpers so routes can keep a single import, and
// adds the pieces that need Node builtins / env: ticket number generation,
// image sniffing and email templates.

import crypto from 'crypto'

export * from './after-sales-shared.js'
import { TYPE_LABELS, STATUS_LABELS, escapeHtml } from './after-sales-shared.js'

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I, like booking codes

export function generateTicketNumber() {
  const bytes = crypto.randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) code += CODE_CHARS[bytes[i] % CODE_CHARS.length]
  return `AS-${code}`
}

// Lightweight image-type sniffing from magic bytes (defense in depth on top
// of the MIME whitelist). Returns one of ALLOWED_PHOTO_TYPES or null.
export function sniffImageType(buffer) {
  if (!buffer || buffer.length < 12) return null
  const b = buffer
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
    // RIFF....WEBP
    if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  }
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    // ISO-BMFF ftyp box: check major brand heic / heix / heif / mif1 / msf1
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11])
    if (['heic', 'heix', 'heif', 'mif1', 'msf1'].includes(brand)) {
      return brand.startsWith('heic') || brand === 'heix' ? 'image/heic' : 'image/heif'
    }
  }
  return null
}

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '')

export function buildNewTicketEmail({ ticket, stylist, bizName }) {
  const dash = `${appUrl()}/after-sales`
  return {
    subject: `New after-sales request ${ticket.ticket_number} (${TYPE_LABELS[ticket.ticket_type] || ticket.ticket_type})`,
    html: `<p>Hi ${escapeHtml(stylist?.name || 'there')}, you have a new after-sales request from ${escapeHtml(bizName || 'your booking page')}.</p>
      <p><strong>Ticket:</strong> ${escapeHtml(ticket.ticket_number)}<br/>
      <strong>Type:</strong> ${escapeHtml(TYPE_LABELS[ticket.ticket_type] || ticket.ticket_type)}<br/>
      <strong>Name:</strong> ${escapeHtml(ticket.customer_name || 'Not provided')}<br/>
      <strong>Phone:</strong> ${escapeHtml(ticket.phone_number)}<br/>
      <strong>Service:</strong> ${escapeHtml(ticket.service_item || 'Not specified')}<br/>
      ${ticket.original_booking_code ? `<strong>Original booking code:</strong> ${escapeHtml(ticket.original_booking_code)}<br/>` : ''}
      <strong>Description:</strong></p>
      <p>${escapeHtml(ticket.description)}</p>
      <p><a href="${dash}">Open the after-sales dashboard</a></p>`,
  }
}

export function buildStatusUpdateEmail({ ticket, status }) {
  const label = STATUS_LABELS[status] || status
  const track = `${appUrl()}/after-sales/track?ticket=${encodeURIComponent(ticket.ticket_number)}`
  return {
    subject: `Update on your request ${ticket.ticket_number}`,
    html: `<p>Your after-sales request <strong>${escapeHtml(ticket.ticket_number)}</strong> (${escapeHtml(TYPE_LABELS[ticket.ticket_type] || ticket.ticket_type)}${ticket.service_item ? `, ${escapeHtml(ticket.service_item)}` : ''}) is now <strong>${escapeHtml(label)}</strong>.</p>
      ${ticket.resolution ? `<p><strong>Result:</strong> ${escapeHtml(ticket.resolution)}</p>` : ''}
      <p><a href="${track}">Check your request status</a></p>`,
  }
}

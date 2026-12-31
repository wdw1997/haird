import test from 'node:test'
import assert from 'node:assert/strict'
import {
  generateTicketNumber,
  sniffImageType,
  buildNewTicketEmail,
  buildStatusUpdateEmail,
} from '../lib/after-sales.js'
import {
  normalizeTicketNumber,
  isValidTicketNumber,
  isTicketType,
  isTicketStatus,
  canTransition,
  validateTicketSubmission,
  validateTicketUpdate,
  buildCustomerView,
  isValidEmail,
  TICKET_TYPES,
} from '../lib/after-sales-shared.js'

// 1 — ticket numbers use the AS-XXXXXX format and never contain ambiguous characters
test('ticket number format: AS- plus 6 unambiguous characters', () => {
  for (let i = 0; i < 200; i++) {
    const n = generateTicketNumber()
    assert.match(n, /^AS-[A-Z0-9]{6}$/)
    assert.ok(!/[0O1I]/.test(n.replace('AS-', '')), `ambiguous char in ${n}`)
  }
})

// 2 — generated ticket numbers do not collide in practice
test('ticket number generation is unique across 500 draws', () => {
  const seen = new Set()
  for (let i = 0; i < 500; i++) seen.add(generateTicketNumber())
  assert.equal(seen.size, 500)
})

// 3 — ticket number validation normalizes and rejects junk
test('ticket number validation: normalize, accept, reject', () => {
  assert.equal(normalizeTicketNumber('  as-8f3k2p '), 'AS-8F3K2P')
  assert.equal(isValidTicketNumber('as-8f3k2p'), true)
  assert.equal(isValidTicketNumber('AS-ABC234'), true)
  assert.equal(isValidTicketNumber('8F3K2P'), false)      // missing AS- prefix
  assert.equal(isValidTicketNumber('AS-8F3K2PXXYYZZ'), false) // too long
  assert.equal(isValidTicketNumber('AS-8F3K2O'), true)    // any A-Z0-9 accepted on input; generated codes exclude ambiguous chars
  assert.equal(isValidTicketNumber(''), false)
})

// 4 — the four ticket types are the only accepted ones
test('ticket types: complaint/rework/service_quality/other only', () => {
  for (const t of TICKET_TYPES) assert.equal(isTicketType(t), true)
  for (const t of ['refund', 'billing', '', null, 'COMPLAINT']) assert.equal(isTicketType(t), false)
})

// 5 — status vocabulary and the first forward transition
test('statuses and transitions: pending -> in_progress', () => {
  for (const s of ['pending', 'in_progress', 'resolved', 'closed']) assert.equal(isTicketStatus(s), true)
  assert.equal(isTicketStatus('archived'), false)
  assert.equal(isTicketStatus(''), false)
  assert.equal(canTransition('pending', 'in_progress'), true)
  assert.equal(canTransition('pending', 'resolved'), false)
  assert.equal(canTransition('pending', 'pending'), false)
})

// 6 — middle transitions of the forward-only flow
test('transitions: in_progress -> resolved -> closed', () => {
  assert.equal(canTransition('in_progress', 'resolved'), true)
  assert.equal(canTransition('resolved', 'closed'), true)
  assert.equal(canTransition('in_progress', 'closed'), false)
})

// 7 — no status may be skipped in the forward flow
test('transitions: no skipping steps', () => {
  assert.equal(canTransition('pending', 'closed'), false)
  assert.equal(canTransition('in_progress', 'pending'), false) // no going backwards
})

// 8 — closed is terminal and unknown states are rejected
test('transitions: closed is terminal, unknown rejected', () => {
  assert.equal(canTransition('closed', 'pending'), false)
  assert.equal(canTransition('closed', 'resolved'), false)
  assert.equal(canTransition('pending', 'archived'), false)
  assert.equal(canTransition('bogus', 'resolved'), false)
})

// 9 — a complete customer submission validates and normalizes the phone
test('submission validation: valid payload normalizes phone to E.164', () => {
  const result = validateTicketSubmission({
    stylistId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    idempotencyKey: '11111111-2222-4333-8444-555555555555',
    name: ' Jane ',
    phone: '(555) 234-5678',
    email: 'jane@example.com',
    originalBookingCode: ' 8f3k2p ',
    serviceItem: 'Haircut',
    ticketType: 'rework',
    description: 'The cut was uneven.',
  })
  assert.equal(result.ok, true)
  assert.equal(result.data.phone, '+15552345678')
  assert.equal(result.data.name, 'Jane')
  assert.equal(result.data.originalBookingCode, '8F3K2P')
})

// 10 — submission validation rejects bad input with user-facing errors
test('submission validation: rejects bad phone/id/type/description', () => {
  const base = {
    stylistId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    idempotencyKey: '11111111-2222-4333-8444-555555555555',
    name: 'Jane',
    phone: '(555) 234-5678',
    serviceItem: 'Haircut',
    ticketType: 'rework',
    description: 'x',
  }
  assert.equal(validateTicketSubmission({ ...base, phone: '123' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, idempotencyKey: 'not-a-uuid' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, stylistId: 'not-a-uuid' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, ticketType: 'refund' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, description: '   ' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, email: 'not-an-email' }).ok, false)
  assert.equal(validateTicketSubmission({ ...base, email: '' }).ok, true) // email optional
})

// 11 — owner updates: notes/resolution normalize, invalid transitions rejected
test('update validation: notes, resolution and transition rules', () => {
  assert.equal(validateTicketUpdate({ ownerNote: '  hi  ' }, 'pending').ok, true)
  assert.equal(validateTicketUpdate({ ownerNote: '  ' }, 'pending').changes.ownerNote, null)
  assert.equal(validateTicketUpdate({ status: 'in_progress' }, 'pending').ok, true)
  assert.equal(validateTicketUpdate({ status: 'closed' }, 'pending').ok, false)
  assert.equal(validateTicketUpdate({ status: 'bogus' }, 'pending').ok, false)
  assert.equal(validateTicketUpdate({}, 'resolved').changes.resolution, undefined)
})

// 12 — magic-byte sniffing recognizes real images and rejects fake ones
test('image sniffing: jpeg/png/webp magic bytes; garbage rejected', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
  const webp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
  const text = Buffer.from('<script>alert(1)</script>')
  assert.equal(sniffImageType(jpeg), 'image/jpeg')
  assert.equal(sniffImageType(png), 'image/png')
  assert.equal(sniffImageType(webp), 'image/webp')
  assert.equal(sniffImageType(text), null)
  assert.equal(sniffImageType(null), null)
  assert.equal(sniffImageType(Buffer.alloc(4)), null)
})

// 13 — the customer view hides every internal field
test('customer view: internal fields never leak', () => {
  const view = buildCustomerView({
    id: 'internal-id',
    idempotency_key: 'internal-key',
    ticket_number: 'AS-ABC234',
    stylist_id: 'internal',
    ticket_type: 'complaint',
    service_item: 'Color',
    status: 'in_progress',
    description: 'Too dark',
    resolution: 'We will fix it',
    owner_note: 'SECRET internal note',
    phone_number: '+15551234567',
    email: 'jane@example.com',
    attachments: [{ path: 'a/b.jpg' }, { path: 'a/c.jpg' }],
    created_at: '2026-12-31T00:00:00Z',
    updated_at: '2026-12-31T01:00:00Z',
  })
  assert.equal(view.ticket_number, 'AS-ABC234')
  assert.equal(view.status_label, 'In progress')
  assert.equal(view.attachment_count, 2)
  assert.equal(view.resolution, 'We will fix it')
  assert.ok(!('owner_note' in view))
  assert.ok(!('id' in view))
  assert.ok(!('phone_number' in view))
  assert.ok(!('email' in view))
  assert.ok(!('idempotency_key' in view))
  assert.ok(!('stylist_id' in view))
})

// 14 — email validation is strict about the address shape
test('email validation accepts real addresses only', () => {
  assert.equal(isValidEmail('owner@salon.com'), true)
  assert.equal(isValidEmail('a.b+tag@sub.example.co'), true)
  assert.equal(isValidEmail('not-an-email'), false)
  assert.equal(isValidEmail('a@b'), false)
  assert.equal(isValidEmail(''), false)
  assert.equal(isValidEmail('x'.repeat(250) + '@example.com'), false) // over 254 chars
})

// 15 — email templates contain the ticket number and escape user HTML
test('email templates: ticket number included, description HTML escaped', () => {
  const ticket = {
    id: 'x',
    stylist_id: 'y',
    ticket_number: 'AS-ABC234',
    ticket_type: 'complaint',
    customer_name: '<b>Jane</b>',
    phone_number: '+15551234567',
    service_item: 'Haircut',
    description: '<script>alert(1)</script> The cut was uneven.',
    original_booking_code: '8F3K2P',
  }
  const email = buildNewTicketEmail({ ticket, stylist: { name: 'Salon' }, bizName: 'Salon' })
  assert.ok(email.subject.includes('AS-ABC234'))
  assert.ok(email.html.includes('AS-ABC234'))
  assert.ok(email.html.includes('&lt;script&gt;'))
  assert.ok(!email.html.includes('<script>'))
  assert.ok(email.html.includes('8F3K2P'))

  const status = buildStatusUpdateEmail({ ticket: { ...ticket, resolution: 'Fixed' }, status: 'resolved' })
  assert.ok(status.subject.includes('AS-ABC234'))
  assert.ok(status.html.includes('Resolved'))
  assert.ok(status.html.includes('Fixed'))
})

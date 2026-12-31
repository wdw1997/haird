// Customer: check after-sales request progress (public).
// Requires BOTH the ticket number AND the phone number the request was filed
// with — the ticket id alone is never accepted. Rate limited per IP and per
// ticket number to stop brute-force guessing. Only the customer-facing fields
// are returned: internal notes (owner_note), the ticket id, email and phone
// are never exposed.

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeUsPhone } from '@/lib/phone'
import { normalizeTicketNumber, isValidTicketNumber, buildCustomerView } from '@/lib/after-sales'

export const dynamic = 'force-dynamic'

export async function POST(req) {
  let body
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  const ticketNumber = normalizeTicketNumber(body?.ticketNumber)
  const phone = normalizeUsPhone(body?.phone)

  if (!isValidTicketNumber(ticketNumber)) {
    return Response.json({ error: 'Please enter your ticket number (e.g. AS-8F3K2P).' }, { status: 400 })
  }
  if (!phone) {
    return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
  }

  // Two limits: per visitor, and per ticket number so that guessing many
  // phone numbers for one victim cannot be spread across many IP addresses.
  const ip = getClientIp(req)
  const byIp = await checkRateLimit({ key: `after-sales:track:ip:${ip}`, max: 8, windowMs: 60_000 })
  if (!byIp.allowed) {
    return Response.json(
      { error: 'Too many attempts. Please wait a minute and try again.' },
      { status: 429, headers: { 'Retry-After': String(byIp.retryAfterSec) } }
    )
  }
  const byTicket = await checkRateLimit({ key: `after-sales:track:ticket:${ticketNumber}`, max: 10, windowMs: 60_000 })
  if (!byTicket.allowed) {
    return Response.json(
      { error: 'Too many attempts for this ticket number. Please wait a minute and try again.' },
      { status: 429, headers: { 'Retry-After': String(byTicket.retryAfterSec) } }
    )
  }

  const supabaseAdmin = getSupabaseAdmin()

  const { data: ticket, error } = await supabaseAdmin
    .from('after_sales_tickets')
    .select('*')
    .eq('ticket_number', ticketNumber)
    .eq('phone_number', phone)
    .maybeSingle()

  if (error) {
    console.error('[after-sales track] lookup failed:', error)
    return Response.json({ error: 'The system is temporarily unavailable. Please try again in a moment.' }, { status: 503 })
  }
  if (!ticket) {
    // Same answer whether the ticket or the phone is wrong: nothing leaks.
    return Response.json({ error: 'No request found for that ticket number and phone number.' }, { status: 404 })
  }

  return Response.json({ ticket: buildCustomerView(ticket) })
}

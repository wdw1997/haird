// Customer: create an after-sales ticket (public).
// Idempotent per (stylist, idempotencyKey). The email notice never blocks creation.

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { validateTicketSubmission, generateTicketNumber, buildNewTicketEmail } from '@/lib/after-sales'
import { sendTicketEmail } from '@/lib/after-sales-notify'

export const dynamic = 'force-dynamic'

const unavailable = () =>
  Response.json({ error: 'The system is temporarily unavailable. Please try again in a moment.' }, { status: 503 })

export async function POST(req) {
  let body
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  const parsed = validateTicketSubmission(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })
  const d = parsed.data

  const limit = await checkRateLimit({ key: `after-sales:submit:ip:${getClientIp(req)}`, max: 10, windowMs: 60 * 60_000 })
  if (!limit.allowed) {
    return Response.json(
      { error: 'Too many requests. Please wait a little while and try again.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } }
    )
  }

  const supabaseAdmin = getSupabaseAdmin()

  const { data: stylist, error: stylistError } = await supabaseAdmin
    .from('stylists').select('id, name, email').eq('id', d.stylistId).maybeSingle()
  if (stylistError) {
    console.error('[after-sales submit] stylist lookup failed:', stylistError)
    return unavailable()
  }
  if (!stylist) return Response.json({ error: 'Invalid business link.' }, { status: 404 })

  const findExisting = () =>
    supabaseAdmin
      .from('after_sales_tickets')
      .select('id, ticket_number')
      .eq('stylist_id', d.stylistId)
      .eq('idempotency_key', d.idempotencyKey)
      .limit(1)
      .maybeSingle()

  const { data: existing, error: existingError } = await findExisting()
  if (existingError) {
    console.error('[after-sales submit] duplicate check failed:', existingError)
    return unavailable()
  }
  if (existing) return Response.json({ ticket: existing, reused: true })

  let ticket = null
  for (let attempt = 0; attempt < 3 && !ticket; attempt++) {
    const { data, error } = await supabaseAdmin
      .from('after_sales_tickets')
      .insert({
        stylist_id: d.stylistId,
        idempotency_key: d.idempotencyKey,
        ticket_number: generateTicketNumber(),
        customer_name: d.name,
        phone_number: d.phone,
        email: d.email,
        original_booking_code: d.originalBookingCode || null,
        service_item: d.serviceItem,
        ticket_type: d.ticketType,
        description: d.description,
        status: 'pending',
        source: 'web',
        attachments: [],
      })
      .select('*')
      .single()

    if (!error) { ticket = data; break }
    if (error.code !== '23505') {
      console.error('[after-sales submit] insert failed:', error)
      return unavailable()
    }
    // Unique conflict: a concurrent double submit, or a ticket number collision.
    const { data: raced } = await findExisting()
    if (raced) return Response.json({ ticket: raced, reused: true })
  }
  if (!ticket) return unavailable()

  try {
    const { data: biz } = await supabaseAdmin
      .from('business_settings').select('business_name').eq('stylist_id', stylist.id).maybeSingle()
    await sendTicketEmail({
      supabaseAdmin,
      ticket,
      to: stylist.email,
      kind: 'new_ticket',
      ...buildNewTicketEmail({ ticket, stylist, bizName: biz?.business_name || '' }),
    })
  } catch (err) {
    console.error('[after-sales submit] owner email failed (non-blocking):', err)
  }

  return Response.json({ ticket: { id: ticket.id, ticket_number: ticket.ticket_number }, reused: false })
}

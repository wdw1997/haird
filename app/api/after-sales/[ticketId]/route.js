// Salon owner: one after-sales ticket.
// GET  /api/after-sales/[ticketId]            full detail + signed attachment URLs
// PATCH /api/after-sales/[ticketId]           status transition / owner note / resolution
// Only the salon that owns the ticket may read or change it. On a status
// change to resolved/closed, the customer is emailed the result when a valid
// email is on file (recorded in after_sales_notifications; never blocks).

import { requireOwner } from '@/lib/owner-auth'
import { validateTicketUpdate, isValidEmail, buildStatusUpdateEmail } from '@/lib/after-sales'
import { sendTicketEmail } from '@/lib/after-sales-notify'
import { loadOwnedTicket, AFTER_SALES_BUCKET, SIGNED_URL_TTL } from '@/lib/after-sales-data'

export const dynamic = 'force-dynamic'

export async function GET(req, { params }) {
  const { ticketId } = await params
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error

  try {
    const ticket = await loadOwnedTicket(supabaseAdmin, stylist.id, ticketId)
    if (!ticket) return Response.json({ error: 'Request not found.' }, { status: 404 })

    // Attachments are private: hand out short-lived signed URLs.
    const paths = Array.isArray(ticket.attachments) ? ticket.attachments : []
    const attachments = []
    for (const path of paths) {
      if (!String(path).startsWith(`${ticket.id}/`)) continue // never sign anything outside this ticket
      const { data, error: signError } = await supabaseAdmin.storage
        .from(AFTER_SALES_BUCKET)
        .createSignedUrl(String(path), SIGNED_URL_TTL)
      if (!signError && data?.signedUrl) attachments.push({ path, url: data.signedUrl })
      else console.error('[after-sales detail] signed URL failed:', path, signError)
    }

    const { data: notifications } = await supabaseAdmin
      .from('after_sales_notifications')
      .select('id, kind, channel, recipient, subject, status, error, attempts, sent_at, created_at')
      .eq('ticket_id', ticket.id)
      .order('created_at', { ascending: false })
      .limit(20)

    return Response.json({ ticket: { ...ticket, attachments, attachment_paths: paths }, notifications: notifications || [] })
  } catch (err) {
    console.error('[after-sales detail] failed:', err)
    return Response.json({ error: 'Could not load the request.' }, { status: 500 })
  }
}

export async function PATCH(req, { params }) {
  const { ticketId } = await params
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error

  let body
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  try {
    const ticket = await loadOwnedTicket(supabaseAdmin, stylist.id, ticketId)
    if (!ticket) return Response.json({ error: 'Request not found.' }, { status: 404 })

    const parsed = validateTicketUpdate(body, ticket.status)
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })
    const changes = parsed.changes

    const update = {}
    if (changes.status) {
      update.status = changes.status
      if (changes.status === 'resolved') update.resolved_at = new Date().toISOString()
      if (changes.status === 'closed') update.closed_at = new Date().toISOString()
    }
    if (changes.ownerNote !== undefined) update.owner_note = changes.ownerNote
    if (changes.resolution !== undefined) update.resolution = changes.resolution

    const { data: updated, error: updateError } = await supabaseAdmin
      .from('after_sales_tickets')
      .update(update)
      .eq('id', ticket.id)
      .eq('stylist_id', stylist.id)
      .select('*')
      .maybeSingle()
    if (updateError) throw updateError
    if (!updated) return Response.json({ error: 'Could not save the change.' }, { status: 409 })

    // Customer result email — only when we actually have a valid email address.
    if (changes.status && ['resolved', 'closed'].includes(changes.status) && isValidEmail(ticket.email)) {
      try {
        await sendTicketEmail({
          supabaseAdmin,
          ticket: { ...updated, email: ticket.email },
          to: ticket.email,
          kind: 'status_update',
          ...buildStatusUpdateEmail({ ticket: updated, status: changes.status }),
        })
      } catch (err) {
        console.error('[after-sales update] customer email failed (non-blocking):', err)
      }
    }

    return Response.json({ ok: true, ticket: updated })
  } catch (err) {
    console.error('[after-sales update] failed:', err)
    return Response.json({ error: 'Could not save the change.' }, { status: 500 })
  }
}

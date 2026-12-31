// Salon owner: short-lived signed URL for one ticket attachment.
// GET /api/after-sales/[ticketId]/attachment?path=...
// The path must live inside the ticket's own folder — anything else is refused.
// The customer never calls this endpoint; photos are private and only the
// owner (or a signed URL they open) can view them.

import { requireOwner } from '@/lib/owner-auth'
import { loadOwnedTicket, AFTER_SALES_BUCKET, SIGNED_URL_TTL } from '@/lib/after-sales-data'

export const dynamic = 'force-dynamic'

export async function GET(req, { params }) {
  const { ticketId } = await params
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error

  try {
    const ticket = await loadOwnedTicket(supabaseAdmin, stylist.id, ticketId)
    if (!ticket) return Response.json({ error: 'Request not found.' }, { status: 404 })

    const url = new URL(req.url)
    const path = String(url.searchParams.get('path') || '')
    if (!path || !path.startsWith(`${ticket.id}/`) || path.includes('..')) {
      return Response.json({ error: 'Invalid attachment.' }, { status: 400 })
    }

    const { data, error: signError } = await supabaseAdmin.storage
      .from(AFTER_SALES_BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL)
    if (signError || !data?.signedUrl) {
      console.error('[after-sales attachment] signed URL failed:', signError)
      return Response.json({ error: 'Could not open the photo.' }, { status: 404 })
    }

    return Response.json({ url: data.signedUrl })
  } catch (err) {
    console.error('[after-sales attachment] failed:', err)
    return Response.json({ error: 'Could not open the photo.' }, { status: 500 })
  }
}

// Salon owner: retry the "new ticket" email notification for one ticket.
// POST /api/after-sales/[ticketId]/resend
// Used when the first email failed (recorded as status 'failed' in
// after_sales_notifications). Never blocks, never creates a new ticket.

import { requireOwner } from '@/lib/owner-auth'
import { buildNewTicketEmail } from '@/lib/after-sales'
import { sendTicketEmail } from '@/lib/after-sales-notify'
import { loadOwnedTicket } from '@/lib/after-sales-data'

export const dynamic = 'force-dynamic'

export async function POST(req, { params }) {
  const { ticketId } = await params
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error

  try {
    const ticket = await loadOwnedTicket(supabaseAdmin, stylist.id, ticketId)
    if (!ticket) return Response.json({ error: 'Request not found.' }, { status: 404 })
    if (!stylist.email) return Response.json({ error: 'No owner email is configured for this account.' }, { status: 400 })

    const { data: biz } = await supabaseAdmin
      .from('business_settings')
      .select('business_name')
      .eq('stylist_id', stylist.id)
      .maybeSingle()

    const result = await sendTicketEmail({
      supabaseAdmin,
      ticket,
      to: stylist.email,
      kind: 'resend',
      ...buildNewTicketEmail({ ticket, stylist, bizName: biz?.business_name || '' }),
    })

    return Response.json({ ok: true, sent: result.sent, reason: result.reason })
  } catch (err) {
    console.error('[after-sales resend] failed:', err)
    return Response.json({ error: 'Could not resend the notification.' }, { status: 500 })
  }
}

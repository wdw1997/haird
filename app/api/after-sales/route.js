// Salon owner: after-sales dashboard list + stats (login required).
// GET /api/after-sales?search=&status=&type=&limit=
// Only the logged-in salon's own tickets are returned (stylist_id scoped).
// The response also includes stylistId so the page can subscribe to
// Realtime INSERT events for this salon.

import { requireOwner } from '@/lib/owner-auth'
import { isTicketType, TICKET_STATUSES } from '@/lib/after-sales'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 100

export async function GET(req) {
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error

  try {
    const url = new URL(req.url)
    const search = String(url.searchParams.get('search') || '').replace(/[,()"\\]/g, ' ').trim().slice(0, 80)
    const status = String(url.searchParams.get('status') || '').trim()
    const type = String(url.searchParams.get('type') || '').trim()
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), PAGE_SIZE)

    let query = supabaseAdmin
      .from('after_sales_tickets')
      .select('id, ticket_number, stylist_id, ticket_type, customer_name, phone_number, service_item, status, description, attachments, created_at, updated_at, resolved_at, closed_at')
      .eq('stylist_id', stylist.id)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (TICKET_STATUSES.includes(status)) query = query.eq('status', status)
    if (isTicketType(type)) query = query.eq('ticket_type', type)
    if (search) {
      // Phones are stored as +1XXXXXXXXXX, so match them on digits only.
      const raw = String(url.searchParams.get('search') || '').trim()
      const phone = /^[\d\s()+.-]+$/.test(raw) ? raw.replace(/\D/g, '') : search
      query = query.or(
        `ticket_number.ilike.%${search}%,customer_name.ilike.%${search}%,phone_number.ilike.%${phone}%,service_item.ilike.%${search}%`
      )
    }

    const [{ data: tickets, error: listError }, { data: all }] = await Promise.all([
      query,
      supabaseAdmin.from('after_sales_tickets').select('status').eq('stylist_id', stylist.id),
    ])
    if (listError) throw listError

    const counts = { pending: 0, in_progress: 0, resolved: 0, closed: 0 }
    for (const row of all || []) {
      if (counts[row.status] !== undefined) counts[row.status] += 1
    }

    return Response.json({
      stylistId: stylist.id,
      stats: {
        total: (all || []).length,
        ...counts,
      },
      tickets: (tickets || []).map((t) => {
        const { attachments, ...rest } = t
        return { ...rest, attachments_count: Array.isArray(attachments) ? attachments.length : 0 }
      }),
      truncated: (tickets || []).length >= limit,
    })
  } catch (err) {
    console.error('[after-sales list] failed:', err)
    return Response.json({ error: 'Could not load after-sales requests.' }, { status: 500 })
  }
}

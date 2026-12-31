// Server-side data helpers for the after-sales routes.
// Kept out of lib/after-sales.js so that module stays pure and unit-testable
// with `node --test`. Next.js route files must only export HTTP methods, so
// shared logic between routes lives here instead of being re-exported.

import { isValidUuid } from './after-sales'

export const AFTER_SALES_BUCKET = 'after-sales-attachments'
export const SIGNED_URL_TTL = 300 // seconds

// Loads one ticket scoped to the salon, or null. Throws on database errors.
export async function loadOwnedTicket(supabaseAdmin, stylistId, ticketId) {
  if (!isValidUuid(ticketId)) return null
  const { data, error } = await supabaseAdmin
    .from('after_sales_tickets')
    .select('*')
    .eq('id', ticketId)
    .eq('stylist_id', stylistId)
    .maybeSingle()
  if (error) throw error
  return data || null
}

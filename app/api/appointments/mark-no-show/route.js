import { requireOwner } from '@/lib/owner-auth'
import { writeAudit } from '@/lib/audit-log'
import { redactCardNumbers } from '@/lib/redact'

export const dynamic = 'force-dynamic'

const DECISIONS = ['kept_deposit', 'refunded_deposit', 'charged_card', 'waived']

// The salon owner records what happened: the client did not come (and can undo that),
// and what the owner decided to do about it. Veloceia never moves money: "charged_card"
// only means the owner did it in their own payment system.
export async function POST(req) {
  const auth = await requireOwner(req)
  if (auth.error) return auth.error
  const { supabaseAdmin, stylist } = auth

  const body = await req.json().catch(() => ({}))
  const { requestId, action } = body
  if (!requestId || !['mark', 'undo', 'decision'].includes(action)) {
    return Response.json({ error: 'Invalid parameters' }, { status: 400 })
  }

  const { data: row } = await supabaseAdmin
    .from('appointment_requests').select('*').eq('id', requestId).eq('stylist_id', stylist.id).maybeSingle()
  if (!row) return Response.json({ error: 'Booking not found' }, { status: 404 })

  const base = { stylistId: stylist.id, requestId, actor: 'owner', phone: row.phone_number }
  const context = { service: row.service_type, appointment_start: row.requested_start, deposit_mode: row.deposit_mode, amount_cents: row.deposit_amount_cents }

  if (action === 'mark') {
    if (row.status !== 'confirmed') return Response.json({ error: 'Only confirmed bookings can be marked.' }, { status: 409 })
    if (!row.requested_end || new Date(row.requested_end).getTime() > Date.now()) {
      return Response.json({ error: 'This appointment has not finished yet.' }, { status: 409 })
    }
    const { data: updated, error } = await supabaseAdmin
      .from('appointment_requests').update({ status: 'no_show' })
      .eq('id', requestId).eq('stylist_id', stylist.id).eq('status', 'confirmed').select('id').maybeSingle()
    if (error) { console.error('[no-show] mark failed:', error); return Response.json({ error: 'Could not save this. Please try again.' }, { status: 500 }) }
    if (!updated) return Response.json({ error: 'This booking was already updated.' }, { status: 409 })
    await writeAudit(supabaseAdmin, req, { ...base, eventType: 'no_show_marked', details: context }).catch(e => console.error(e))
    return Response.json({ ok: true })
  }

  if (action === 'undo') {
    if (row.status !== 'no_show') return Response.json({ error: 'This booking is not marked as a no-show.' }, { status: 409 })
    const { data: updated, error } = await supabaseAdmin
      .from('appointment_requests').update({ status: 'confirmed' })
      .eq('id', requestId).eq('stylist_id', stylist.id).eq('status', 'no_show').select('id').maybeSingle()
    if (error) { console.error('[no-show] undo failed:', error); return Response.json({ error: 'Could not save this. Please try again.' }, { status: 500 }) }
    if (!updated) return Response.json({ error: 'This booking was already updated.' }, { status: 409 })
    await writeAudit(supabaseAdmin, req, { ...base, eventType: 'no_show_undone', details: context }).catch(e => console.error(e))
    return Response.json({ ok: true })
  }

  // action === 'decision'
  if (row.status !== 'no_show') return Response.json({ error: 'Mark the booking as a no-show first.' }, { status: 409 })
  if (!DECISIONS.includes(body.decision)) return Response.json({ error: 'Invalid decision' }, { status: 400 })
  const note = redactCardNumbers(String(body.note || '').trim().slice(0, 200)) || null
  try {
    await writeAudit(supabaseAdmin, req, { ...base, eventType: 'owner_decision', details: { ...context, decision: body.decision, note } })
  } catch (err) {
    console.error('[no-show] decision audit failed:', err)
    return Response.json({ error: 'Could not save this. Please try again.' }, { status: 503 })
  }
  return Response.json({ ok: true })
}

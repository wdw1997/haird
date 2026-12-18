import { requireOwner } from '@/lib/owner-auth'
import { writeAudit } from '@/lib/audit-log'
import { OWNER_AGREEMENT_TEXT } from '@/lib/deposit'

export const dynamic = 'force-dynamic'

// The salon owner accepts the terms for no-show protection. The feature cannot be
// switched on without this (database CHECK on deposit_owner_agreed_at).
export async function POST(req) {
  const auth = await requireOwner(req)
  if (auth.error) return auth.error
  const { supabaseAdmin, stylist } = auth

  const body = await req.json().catch(() => ({}))
  if (body.agreed !== true) return Response.json({ error: 'Please tick the box to agree.' }, { status: 400 })

  const agreedAt = new Date().toISOString()
  try {
    await writeAudit(supabaseAdmin, req, {
      stylistId: stylist.id, eventType: 'owner_agreement', actor: 'owner',
      details: { text: OWNER_AGREEMENT_TEXT, owner_email: stylist.email || null },
    })
  } catch (err) {
    console.error('[owner-agreement]', err)
    return Response.json({ error: 'Could not save your agreement. Please try again.' }, { status: 503 })
  }

  // If the salon already has a settings row, stamp it now; a brand-new row gets the
  // timestamp from the settings page's own save.
  await supabaseAdmin.from('business_settings').update({ deposit_owner_agreed_at: agreedAt }).eq('stylist_id', stylist.id)
  return Response.json({ ok: true, agreed_at: agreedAt })
}

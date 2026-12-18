import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getCalendarEventStates } from '@/lib/google-calendar'

export const dynamic = 'force-dynamic'

// Owner only: the confirmed bookings that are still ahead, each with a flag that
// says whether its Google Calendar event still exists (so a booking the owner
// deleted straight in Google shows up as "removed from calendar").
export async function POST(req) {
  const supabaseAdmin = getSupabaseAdmin()

  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Please log in first' }, { status: 401 })

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) return Response.json({ error: 'Session expired' }, { status: 401 })

  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('id').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) return Response.json({ error: 'Account not found' }, { status: 404 })

  const { data: rows, error } = await supabaseAdmin
    .from('appointment_requests')
    .select('id, client_id, phone_number, service_type, requested_start, requested_end, source, sms_consent, google_event_id, deposit_mode, deposit_amount_cents, deposit_confirmed_at, deposit_resolution, deposit_reference')
    .eq('stylist_id', stylist.id)
    .eq('status', 'confirmed')
    .gte('requested_end', new Date().toISOString())
    .order('requested_start', { ascending: true })
    .limit(50)
  if (error) {
    console.error('Upcoming bookings query failed:', error)
    return Response.json({ error: 'Could not load bookings.' }, { status: 500 })
  }

  // Finished appointments of the last 14 days: the salon marks the ones nobody came to.
  const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()
  const { data: pastRows } = await supabaseAdmin
    .from('appointment_requests')
    .select('id, client_id, phone_number, service_type, requested_start, requested_end, status, deposit_mode, deposit_amount_cents, deposit_consented_at, deposit_confirmed_at, deposit_resolution, deposit_reference')
    .eq('stylist_id', stylist.id)
    .in('status', ['confirmed', 'no_show'])
    .lt('requested_end', new Date().toISOString())
    .gte('requested_end', twoWeeksAgo)
    .order('requested_start', { ascending: false })
    .limit(30)

  // Latest decision the salon recorded for each no-show.
  const decisions = {}
  const noShowIds = (pastRows || []).filter((r) => r.status === 'no_show').map((r) => r.id)
  if (noShowIds.length) {
    const { data: decisionRows } = await supabaseAdmin
      .from('deposit_audit_log')
      .select('request_id, details, created_at')
      .eq('stylist_id', stylist.id)
      .eq('event_type', 'owner_decision')
      .in('request_id', noShowIds)
      .order('created_at', { ascending: true })
    ;(decisionRows || []).forEach((d) => { decisions[d.request_id] = d.details?.decision || null })
  }

  const names = {}
  const clientIds = [...new Set([...(rows || []), ...(pastRows || [])].map((r) => r.client_id).filter(Boolean))]
  if (clientIds.length) {
    const { data: clients } = await supabaseAdmin.from('clients').select('id, name').in('id', clientIds)
    ;(clients || []).forEach((c) => { names[c.id] = c.name })
  }

  let states = {}
  try {
    states = await getCalendarEventStates(stylist.id, (rows || []).map((r) => r.google_event_id))
  } catch (err) {
    console.error('Calendar state check failed:', err)
  }

  return Response.json({
    recent: (pastRows || []).map((r) => ({
      id: r.id,
      customer_name: names[r.client_id] || null,
      phone_number: r.phone_number,
      service_type: r.service_type,
      requested_start: r.requested_start,
      status: r.status,
      deposit_mode: r.deposit_mode || null,
      deposit_amount_cents: r.deposit_amount_cents || null,
      customer_agreed: !!r.deposit_consented_at,
      deposit_confirmed_at: r.deposit_confirmed_at || null,
      deposit_resolution: r.deposit_resolution || null,
      deposit_reference: r.deposit_reference || null,
      decision: decisions[r.id] || null,
    })),
    bookings: (rows || []).map((r) => ({
      id: r.id,
      customer_name: names[r.client_id] || null,
      phone_number: r.phone_number,
      service_type: r.service_type,
      requested_start: r.requested_start,
      requested_end: r.requested_end,
      source: r.source,
      sms_consent: !!r.sms_consent,
      deposit_mode: r.deposit_mode || null,
      deposit_amount_cents: r.deposit_amount_cents || null,
      deposit_confirmed_at: r.deposit_confirmed_at || null,
      deposit_resolution: r.deposit_resolution || null,
      deposit_reference: r.deposit_reference || null,
      // none = never had a calendar event; unknown = could not check
      calendar_state: r.google_event_id ? (states[r.google_event_id] || 'unknown') : 'none',
    })),
  })
}

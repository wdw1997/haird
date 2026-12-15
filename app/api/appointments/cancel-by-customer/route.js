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
    .select('id, client_id, phone_number, service_type, requested_start, requested_end, source, sms_consent, google_event_id')
    .eq('stylist_id', stylist.id)
    .eq('status', 'confirmed')
    .gte('requested_end', new Date().toISOString())
    .order('requested_start', { ascending: true })
    .limit(50)
  if (error) {
    console.error('Upcoming bookings query failed:', error)
    return Response.json({ error: 'Could not load bookings.' }, { status: 500 })
  }

  const names = {}
  const clientIds = [...new Set((rows || []).map((r) => r.client_id).filter(Boolean))]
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
    bookings: (rows || []).map((r) => ({
      id: r.id,
      customer_name: names[r.client_id] || null,
      phone_number: r.phone_number,
      service_type: r.service_type,
      requested_start: r.requested_start,
      requested_end: r.requested_end,
      source: r.source,
      sms_consent: !!r.sms_consent,
      // none = never had a calendar event; unknown = could not check
      calendar_state: r.google_event_id ? (states[r.google_event_id] || 'unknown') : 'none',
    })),
  })
}

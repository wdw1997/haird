import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req) {
  try {
    const { stylistId, phone } = await req.json()
    if (!UUID_RE.test(String(stylistId || ''))) {
      return Response.json({ error: 'Invalid salon link.' }, { status: 400 })
    }

    const normalized = normalizeUsPhone(phone)
    if (!normalized) {
      return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
    }

    const ip = getClientIp(req)
    const rl = await checkRateLimit({ key: `lookup:${ip}:${stylistId}`, max: 8, windowMs: 60_000 })
    if (!rl.allowed) {
      return Response.json(
        { error: 'Too many lookup attempts. Please wait a minute and try again.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      )
    }

    const supabaseAdmin = getSupabaseAdmin()
    const { data: requests, error } = await supabaseAdmin
      .from('appointment_requests')
      .select('id, service_type, requested_start, requested_end, status')
      .eq('stylist_id', stylistId)
      .eq('phone_number', normalized)
      .in('status', ['pending', 'confirmed'])
      .order('requested_start', { ascending: true })

    if (error) throw error

    const { data: biz } = await supabaseAdmin
      .from('business_settings')
      .select('business_name, contact_phone, timezone')
      .eq('stylist_id', stylistId)
      .maybeSingle()

    return Response.json({
      appointments: requests || [],
      salon: {
        name: biz?.business_name || 'Salon',
        phone: biz?.contact_phone || '',
        timezone: biz?.timezone || 'America/New_York',
      },
    })
  } catch (err) {
    console.error('Lookup appointment error:', err)
    return Response.json({ error: 'Failed to look up bookings.' }, { status: 500 })
  }
}

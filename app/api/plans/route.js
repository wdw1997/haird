import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

// What each plan / the top-up pack includes, read from the quota_plans table so the
// dashboard never shows numbers that differ from what the database really grants.
// These are public marketing numbers (same as the pricing page), so no login is needed.
export async function GET() {
  const { data, error } = await getSupabaseAdmin().from('quota_plans').select('*')
  if (error || !data) {
    console.error('plans lookup failed:', error?.message)
    return Response.json({ error: 'unavailable' }, { status: 500 })
  }
  const plans = {}
  for (const p of data) plans[p.plan_type] = { chat: p.chat_limit, voice: p.voice_limit, confirm_sms: p.confirm_sms_limit }
  return Response.json({ plans }, { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } })
}

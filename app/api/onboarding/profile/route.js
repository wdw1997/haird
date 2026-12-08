import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { validateProfile } from '@/lib/profile-validation'

export const dynamic = 'force-dynamic'

// Saves the salon profile from the setup wizard. Everything is validated HERE,
// on the server (the browser checks are only for convenience), and the salon is
// always the logged-in user's own — never an id the browser sends.
export async function POST(req) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Please log in first' }, { status: 401 })

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) return Response.json({ error: 'Session expired, please log in again' }, { status: 401 })

  let body
  try { body = await req.json() } catch { return Response.json({ error: 'Invalid request' }, { status: 400 }) }

  const result = validateProfile(body)
  if (!result.ok) {
    return Response.json({ error: Object.values(result.errors)[0], errors: result.errors }, { status: 400 })
  }

  const supabaseAdmin = getSupabaseAdmin()
  const { data: stylist } = await supabaseAdmin.from('stylists').select('id').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) return Response.json({ error: 'Account not found' }, { status: 404 })

  const { data: existing } = await supabaseAdmin.from('business_settings').select('stylist_id').eq('stylist_id', stylist.id).maybeSingle()
  const fields = { ...result.value, updated_at: new Date().toISOString() }

  let saveError
  if (existing) {
    // Only the fields the wizard asks about; every other Settings option is left alone.
    ;({ error: saveError } = await supabaseAdmin.from('business_settings').update(fields).eq('stylist_id', stylist.id))
  } else {
    // First save: give the options the wizard doesn't ask about the defaults Settings starts with.
    ;({ error: saveError } = await supabaseAdmin.from('business_settings').insert({
      stylist_id: stylist.id, ...fields,
      booking_mode: 'ai_collect_manual_confirm', min_advance_hours: 24, tone: 'friendly', use_emoji: false,
    }))
  }
  if (saveError) {
    console.error('Onboarding profile save failed:', saveError)
    return Response.json({ error: 'Could not save your details — please try again.' }, { status: 500 })
  }

  return Response.json({ success: true, profile: result.value })
}

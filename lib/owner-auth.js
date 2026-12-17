import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

// Shared login check for the salon-owner API routes. Returns { supabaseAdmin, stylist }
// or { error: Response } that the route can return as is.
export async function requireOwner(req) {
  const supabaseAdmin = getSupabaseAdmin()
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return { error: Response.json({ error: 'Please log in first' }, { status: 401 }) }

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) return { error: Response.json({ error: 'Session expired' }, { status: 401 }) }

  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) return { error: Response.json({ error: 'Account not found' }, { status: 404 }) }
  return { supabaseAdmin, stylist }
}

import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

const MESSAGE_LIMIT = 600       // most recent messages read
const PER_CONVERSATION = 60     // newest messages shown per conversation

// Owner-only: the chat / text history with clients, grouped into conversations.
// Web chats are stored per browser session, so conversations are grouped by client when we
// know who it is, otherwise by the session.
export async function GET(req) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Please log in first' }, { status: 401 })

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) return Response.json({ error: 'Session expired' }, { status: 401 })

  const supabaseAdmin = getSupabaseAdmin()
  const { data: stylist } = await supabaseAdmin.from('stylists').select('id').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) return Response.json({ error: 'Account not found' }, { status: 404 })

  const [{ data: rows, error }, { data: biz }] = await Promise.all([
    supabaseAdmin.from('messages')
      .select('id, client_id, phone_number, channel, direction, body, created_at')
      .eq('stylist_id', stylist.id)
      .order('created_at', { ascending: false })
      .limit(MESSAGE_LIMIT),
    supabaseAdmin.from('business_settings').select('timezone').eq('stylist_id', stylist.id).maybeSingle(),
  ])
  if (error) {
    console.error('[inbox] load failed:', error)
    return Response.json({ error: 'Could not load the conversation history.' }, { status: 500 })
  }

  const clientIds = [...new Set((rows || []).map((r) => r.client_id).filter(Boolean))]
  const clients = {}
  if (clientIds.length) {
    const { data: cs } = await supabaseAdmin.from('clients').select('id, name, phone_number').in('id', clientIds)
    ;(cs || []).forEach((c) => { clients[c.id] = c })
  }

  const groups = new Map()
  for (const r of rows || []) {            // newest first
    const key = r.client_id || r.phone_number || r.id
    if (!groups.has(key)) {
      const c = r.client_id ? clients[r.client_id] : null
      groups.set(key, {
        key,
        name: c?.name || null,
        phone: c?.phone_number || (String(r.phone_number || '').startsWith('web-') ? null : r.phone_number),
        channel: r.channel || 'web',
        last_at: r.created_at,
        count: 0,
        messages: [],
      })
    }
    const g = groups.get(key)
    g.count += 1
    if (g.messages.length < PER_CONVERSATION) {
      g.messages.push({ id: r.id, direction: r.direction, body: r.body, created_at: r.created_at })
    }
  }
  const conversations = [...groups.values()].map((g) => ({ ...g, messages: g.messages.reverse() })) // oldest first inside a thread

  return Response.json({
    timezone: biz?.timezone || 'America/New_York',
    truncated: (rows || []).length >= MESSAGE_LIMIT,
    conversations,
  })
}

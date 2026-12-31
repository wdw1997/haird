import { createHash } from 'crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { consumeQuota, refundQuota, quotaReason } from '@/lib/quota'
import { generateAssistantReply } from '@/lib/ai-reply'
import { isWebChatEnabled } from '@/lib/web-chat'
import { normalizeUsPhone } from '@/lib/phone'
import { matchSimpleQuestion } from '@/lib/templates'
import { redactCardNumbers } from '@/lib/redact'
import { waitReply } from '@/lib/queue'
import { detectAfterSalesIntent } from '@/lib/after-sales-keywords'

export const dynamic = 'force-dynamic'
const CHANNEL = 'web'

// Limits for this public, unauthenticated endpoint. Every message costs an AI
// call that is billed against the salon's quota, so abuse protection matters.
const MAX_MESSAGE_CHARS = 500
const PER_SESSION_PER_HOUR = 40
const PER_SESSION_PER_DAY = 80
const PER_IP_PER_HOUR = 40
const PER_IP_PER_DAY = 120
const PER_SALON_PER_HOUR = 300
// The Nth identical message in a row is treated as a bot / harassment, like the old SMS assistant did.
const REPEAT_THRESHOLD = 3

const normalizeText = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function clientIp(req) {
  const fwd = req.headers.get('x-forwarded-for')
  return (fwd ? fwd.split(',')[0] : req.headers.get('x-real-ip') || 'unknown').trim()
}

export async function POST(req, { params }) {
  const { stylistId } = await params
  const supabaseAdmin = getSupabaseAdmin()

  let body
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  const sessionId = String(body.sessionId || '')
  // Card numbers are blanked before the text is saved or sent to the AI.
  const message = redactCardNumbers(String(body.message || '').trim())
  const name = String(body.name || '').trim().slice(0, 100)
  const phone = String(body.phone || '').trim()
  const agreed = body.agreed === true

  if (!UUID_RE.test(sessionId) || !message) {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return Response.json({ error: `Please keep messages under ${MAX_MESSAGE_CHARS} characters.` }, { status: 400 })
  }
  const normalizedPhone = normalizeUsPhone(phone)
  if (!normalizedPhone) {
    return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
  }
  // Same opt-in as the booking form: the customer is texted when the owner
  // confirms, so consent has to be given before the conversation starts.
  if (!agreed) {
    return Response.json({ error: 'Please confirm you agree to receive text messages.' }, { status: 400 })
  }

  // Batch 2: read-only after-sales signal. Pure keyword classification on the
  // customer's inbound text — no DB writes, no AI call, no quota. It only gets
  // attached to the final success response when an intent is detected, so for
  // normal traffic the response JSON is byte-for-byte unchanged.
  const afterSalesHint = detectAfterSalesIntent(message, { direction: 'inbound' })

  const { data: stylist } = await supabaseAdmin.from('stylists').select('*').eq('id', stylistId).maybeSingle()
  if (!stylist) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }
  if (!isWebChatEnabled(stylist)) {
    return Response.json({ error: 'chat_unavailable', message: 'This chat has reached its limit for now — please use the booking form or call us.' }, { status: 403 })
  }

  // Rate limits: per browser session, per IP, and per salon.
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const ipHash = createHash('sha256').update(clientIp(req)).digest('hex').slice(0, 32)
  const historyKey = `web-${sessionId}`

  const count = (q) => q.then(r => r.count || 0)
  const [sessionHour, sessionDay, ipHour, ipDay, salonHour] = await Promise.all([
    count(supabaseAdmin.from('messages').select('id', { count: 'exact', head: true })
      .eq('stylist_id', stylistId).eq('phone_number', historyKey).eq('direction', 'inbound').gte('created_at', hourAgo)),
    count(supabaseAdmin.from('messages').select('id', { count: 'exact', head: true })
      .eq('stylist_id', stylistId).eq('phone_number', historyKey).eq('direction', 'inbound').gte('created_at', dayAgo)),
    count(supabaseAdmin.from('web_chat_hits').select('id', { count: 'exact', head: true })
      .eq('ip_hash', ipHash).gte('created_at', hourAgo)),
    count(supabaseAdmin.from('web_chat_hits').select('id', { count: 'exact', head: true })
      .eq('ip_hash', ipHash).gte('created_at', dayAgo)),
    count(supabaseAdmin.from('web_chat_hits').select('id', { count: 'exact', head: true })
      .eq('stylist_id', stylistId).gte('created_at', hourAgo)),
  ])
  if (sessionHour >= PER_SESSION_PER_HOUR || sessionDay >= PER_SESSION_PER_DAY
    || ipHour >= PER_IP_PER_HOUR || ipDay >= PER_IP_PER_DAY
    || salonHour >= PER_SALON_PER_HOUR) {
    return Response.json({
      error: 'rate_limited',
      message: "You've reached the chat limit for now — please use the Quick form tab or call the shop.",
    }, { status: 429 })
  }
  await supabaseAdmin.from('web_chat_hits').insert({ ip_hash: ipHash, stylist_id: stylistId })

  const { data: biz } = await supabaseAdmin.from('business_settings').select('*').eq('stylist_id', stylistId).maybeSingle()

  let matchedClientId = null
  const { data: existingClient } = await supabaseAdmin
    .from('clients').select('id').eq('phone_number', normalizedPhone).eq('stylist_id', stylistId).maybeSingle()
  if (existingClient) {
    matchedClientId = existingClient.id
  } else {
    const { data: newClient } = await supabaseAdmin
      .from('clients').insert({ stylist_id: stylistId, phone_number: normalizedPhone, name: name || null, channel: 'web' })
      .select('id').single()
    if (newClient) matchedClientId = newClient.id
  }

  // The same message over and over in a row is a bot or harassment, not a
  // conversation — answer without an AI call (and without using any allowance).
  const { data: recentInbound } = await supabaseAdmin.from('messages').select('body')
    .eq('stylist_id', stylistId).eq('phone_number', historyKey).eq('direction', 'inbound')
    .order('created_at', { ascending: false }).limit(REPEAT_THRESHOLD)
  if (recentInbound?.length === REPEAT_THRESHOLD
    && recentInbound.every(m => normalizeText(m.body) === normalizeText(message))) {
    const callLine = biz?.contact_phone ? ` call ${biz.contact_phone} or` : ''
    return Response.json({
      reply: `It looks like that message was sent a few times. For anything urgent, please${callLine} use the Quick form tab.`,
      requested: false,
    })
  }

  await supabaseAdmin.from('messages').insert({
    stylist_id: stylistId, client_id: matchedClientId, phone_number: historyKey, channel: CHANNEL, direction: 'inbound', body: message,
  })

  // Walk-in wait questions get a fixed, server-computed answer: no AI call, no quota.
  const wait = await waitReply(supabaseAdmin, stylistId, message)
  if (wait) {
    await supabaseAdmin.from('messages').insert({
      stylist_id: stylistId, client_id: matchedClientId, phone_number: historyKey, channel: CHANNEL, direction: 'outbound', body: wait.reply,
    })
    return Response.json({ reply: wait.reply, queue: wait.queue, requested: false })
  }

  // Plain lookups (hours, address, phone) are answered straight from the salon's
  // settings: no AI call, nothing deducted from the monthly allowance.
  const templateReply = matchSimpleQuestion(message, biz)
  if (templateReply) {
    await supabaseAdmin.from('messages').insert({
      stylist_id: stylistId, client_id: matchedClientId, phone_number: historyKey, channel: CHANNEL, direction: 'outbound', body: templateReply,
    })
    return Response.json({ reply: templateReply, requested: false })
  }

  // Anyone can type any phone number here, so the AI is deliberately given
  // NO stored client details (formulas, history) and a history scoped to this
  // browser session — a stranger can't use someone else's number to read
  // their data back out of the assistant.
  // Reserve one AI-chat unit BEFORE paying for the AI call. The database does
  // the check and the deduction in one atomic step, so many visitors chatting
  // at once can never push the salon past its limit.
  const spent = await consumeQuota(supabaseAdmin, stylist, 'chat')
  if (!spent.ok) {
    return Response.json({ error: 'chat_unavailable', message: 'This chat has reached its limit for now — please use the booking form or call us.' }, { status: 403 })
  }

  let reply, booking, bookingCreated, bookingConfirmed, deposit
  try {
    ;({ reply, booking, bookingCreated, bookingConfirmed, deposit } = await generateAssistantReply({
      supabaseAdmin, stylist, biz, channel: CHANNEL, contactId: historyKey, body: message,
      client: null, isNewClient: true, matchedClientId,
      historyKey, customerPhone: normalizedPhone, customerName: name || null, smsConsent: true,
    }))
  } catch (err) {
    console.error('Web chat AI call failed:', err)
    await refundQuota(supabaseAdmin, stylist, 'chat')
    return Response.json({ error: 'Something went wrong — please try again.' }, { status: 500 })
  }

  await supabaseAdmin.from('messages').insert({
    stylist_id: stylistId, client_id: matchedClientId, phone_number: historyKey, channel: CHANNEL, direction: 'outbound', body: reply,
  })

  return Response.json({
    reply,
    requested: !!bookingCreated,
    confirmed: !!bookingConfirmed,
    deposit: deposit || null,
    ...(afterSalesHint.intent !== 'none' ? { afterSalesHint } : {}),
  })
}

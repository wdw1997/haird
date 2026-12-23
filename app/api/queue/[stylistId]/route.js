// Public walk-in line: view (GET), join (POST), leave (DELETE).
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { normalizeUsPhone } from '@/lib/phone'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { redactCardNumbers } from '@/lib/redact'
import { UUID_RE, loadLine, joinLine, estimateWait, peopleIn } from '@/lib/queue'

export const dynamic = 'force-dynamic'

const fail = (error, status) => Response.json({ error }, { status })
const tooMany = () => fail('Too many tries. Please wait a few minutes.', 429)

export async function GET(req, { params }) {
  const { stylistId } = await params
  if (!UUID_RE.test(stylistId)) return fail('Not found', 404)
  const limit = await checkRateLimit({ key: `queue-view:${getClientIp(req)}`, max: 120, windowMs: 60_000 })
  if (!limit.allowed) return tooMany()

  try {
    const line = await loadLine(getSupabaseAdmin(), stylistId)
    if (!line) return fail('Not found', 404)
    const url = new URL(req.url)
    const mine = line.tickets.find(t => t.id === url.searchParams.get('t'))
    const ahead = mine
      ? line.tickets.filter(t => t.seq < mine.seq && (t.status === 'waiting' || t.status === 'called'))
      : line.tickets.filter(t => t.status === 'waiting' || t.status === 'called')
    const serving = line.tickets.filter(t => t.status === 'in_service')

    return Response.json({
      business_name: line.businessName,
      state: line.state,
      allow_remote: line.settings.allow_remote,
      can_join: line.settings.allow_remote || url.searchParams.get('k') === line.settings.shop_code,
      services: line.services,
      ahead: peopleIn(ahead),
      estimate: estimateWait({ tickets: [...serving, ...ahead], chairs: line.chairs, delay: line.delay }),
      // No name or phone here: this endpoint is public.
      ticket: mine ? { code: mine.code, status: mine.status, party_size: mine.party_size, service: mine.service_name } : null,
    })
  } catch (err) {
    console.error('[queue GET]', err)
    return fail('The line is temporarily unavailable.', 503)
  }
}

export async function POST(req, { params }) {
  const { stylistId } = await params
  if (!UUID_RE.test(stylistId)) return fail('Not found', 404)
  const byIp = await checkRateLimit({ key: `queue-join:${getClientIp(req)}`, max: 8, windowMs: 600_000 })
  const byShop = await checkRateLimit({ key: `queue-join-shop:${stylistId}`, max: 60, windowMs: 600_000 })
  if (!byIp.allowed || !byShop.allowed) return tooMany()

  const body = await req.json().catch(() => null)
  if (!body) return fail('Invalid request', 400)
  const name = redactCardNumbers(String(body.name || '').trim().slice(0, 40))
  const phone = normalizeUsPhone(body.phone)
  const serviceNames = Array.isArray(body.services) ? body.services.map(String) : []
  if (!name) return fail('Please enter your name.', 400)
  if (!phone) return fail('Please enter a valid US phone number.', 400)

  try {
    const supabaseAdmin = getSupabaseAdmin()
    const line = await loadLine(supabaseAdmin, stylistId)
    if (!line) return fail('Not found', 404)
    if (line.state !== 'open') return fail("The line isn't taking new people right now.", 409)
    if (!line.settings.allow_remote && body.k !== line.settings.shop_code) {
      return fail('Please scan the QR code at the shop to join.', 403)
    }
    if (line.services.length && !line.services.some(s => serviceNames.includes(s.name))) {
      return fail('Please choose a service.', 400)
    }
    const { data, error } = await joinLine(supabaseAdmin, line, {
      name, phone, serviceNames, party: body.party, source: 'web', max: line.settings.max_people,
    })
    if (error) throw error
    if (!data.ok) {
      return fail(data.reason === 'full'
        ? 'The line is full right now. Please try again later.'
        : 'This phone number already has a spot. Please ask at the counter if you lost your page.', 409)
    }
    return Response.json({ ticketId: data.id })
  } catch (err) {
    console.error('[queue POST]', err)
    return fail('Could not join the line. Please try again.', 500)
  }
}

export async function DELETE(req, { params }) {
  const { stylistId } = await params
  const ticket = new URL(req.url).searchParams.get('t')
  if (!UUID_RE.test(stylistId) || !UUID_RE.test(ticket || '')) return fail('Not found', 404)
  // The unguessable ticket id is what proves this is your own spot.
  const { error } = await getSupabaseAdmin().from('queue_tickets')
    .update({ status: 'left', finished_at: new Date().toISOString() })
    .eq('id', ticket).eq('stylist_id', stylistId).in('status', ['waiting', 'called'])
  if (error) return fail('Could not leave the line. Please try again.', 500)
  return Response.json({ ok: true })
}

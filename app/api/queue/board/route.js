// Barber's line board (login required): list (GET) and actions (POST).
import { requireOwner } from '@/lib/owner-auth'
import { normalizeUsPhone } from '@/lib/phone'
import { UUID_RE, loadLine, joinLine, estimateWait, peopleIn, ACTIVE } from '@/lib/queue'

export const dynamic = 'force-dynamic'
const fail = (error, status = 400) => Response.json({ error }, { status })

// action -> [statuses it may start from, new status, timestamp column]
const MOVES = {
  start: [['waiting', 'called'], 'in_service', 'started_at'],
  done: [['in_service'], 'done', 'finished_at'],
  skip: [['waiting', 'called'], 'skipped', 'finished_at'], // never counted as a no-show
  undo: [['skipped', 'called'], 'waiting', null],          // keeps the original place
}

export async function GET(req) {
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error
  try {
    const line = await loadLine(supabaseAdmin, stylist.id)
    return Response.json({
      stylistId: stylist.id,
      state: line.state,
      delay: line.delay,
      chairs: line.chairs,
      timeout: line.settings.call_timeout_min,
      services: line.services,
      waiting: peopleIn(line.tickets),
      estimate: estimateWait({ tickets: line.tickets, chairs: line.chairs, delay: line.delay }),
      tickets: line.tickets.filter(t => ACTIVE.includes(t.status) || t.status === 'skipped'),
    })
  } catch (err) {
    console.error('[queue board]', err)
    return fail('Could not load the line.', 500)
  }
}

export async function POST(req) {
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error
  const body = await req.json().catch(() => ({}))
  const { action, id } = body

  try {
    const line = await loadLine(supabaseAdmin, stylist.id)
    const setSettings = (patch) => supabaseAdmin.from('queue_settings')
      .upsert({ stylist_id: stylist.id, ...patch, updated_at: new Date().toISOString() })
    let result

    if (MOVES[action] && UUID_RE.test(id || '')) {
      const [from, to, column] = MOVES[action]
      result = await supabaseAdmin.from('queue_tickets')
        .update({ status: to, ...(column ? { [column]: new Date().toISOString() } : { called_at: null, finished_at: null }) })
        .eq('id', id).eq('stylist_id', stylist.id).in('status', from).select('id')
      if (!result.error && !result.data.length) return fail('That customer was already updated. The list is refreshed.', 409)
    } else if (action === 'call_next') {
      result = await supabaseAdmin.rpc('queue_call_next', { p_stylist: stylist.id, p_date: line.clock.date })
      if (!result.error && !result.data) return fail('Nobody is waiting.', 409)
    } else if (action === 'add') {
      const name = String(body.name || '').trim()
      const phone = body.phone ? normalizeUsPhone(body.phone) : null
      if (!name) return fail('Enter a name.')
      if (body.phone && !phone) return fail('Enter a valid US phone number, or leave it empty.')
      result = await joinLine(supabaseAdmin, line, {
        name, phone, serviceNames: [String(body.service || '')], party: body.party, source: 'counter', max: null,
      })
      if (!result.error && !result.data.ok) return fail('That phone number is already in the line.', 409)
    } else if (action === 'pause' || action === 'resume') {
      result = await setSettings(action === 'pause' ? { paused: true } : { paused: false, closed_date: null })
    } else if (action === 'close_today') {
      result = await setSettings({ closed_date: line.clock.date })
    } else if (action === 'slower' || action === 'clear_delay') {
      result = await setSettings({
        delay_minutes: action === 'slower' ? Math.min(line.delay + 10, 240) : 0, delay_date: line.clock.date,
      })
    } else {
      return fail('Unknown action')
    }
    if (result.error) throw result.error
    void (async () => {
      try {
        const { error: cleanupError } = await supabaseAdmin.from('queue_tickets').delete()
          .eq('stylist_id', stylist.id)
          .lt('queue_date', new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10))
        if (cleanupError) console.error('[queue cleanup] old tickets:', cleanupError)
      } catch (err) {
        console.error('[queue cleanup] old tickets:', err)
      }
    })()
    return Response.json({ ok: true })
  } catch (err) {
    console.error('[queue action]', err)
    return fail('That did not save. Please try again.', 500)
  }
}

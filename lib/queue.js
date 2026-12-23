// Walk-in line: shared server logic (settings, open/closed, wait estimate).
import { sanitizeForPrompt } from './sanitize'

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const ACTIVE = ['waiting', 'called', 'in_service']

export const DEFAULT_SETTINGS = {
  enabled: false, paused: false, closed_date: null, delay_minutes: 0, delay_date: null,
  allow_remote: false, chairs: null, max_people: 10, call_timeout_min: 5, stop_before_close_min: 30,
  hours: Array.from({ length: 7 }, () => ({ open: '09:00', close: '19:00' })),
}

export function shopClock(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t) => parts.find(p => p.type === t)?.value
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  }
}

const toMinutes = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

// 'open' | 'off' | 'paused' | 'closed_today' | 'outside_hours'
export function lineState(settings, clock) {
  if (!settings.enabled) return 'off'
  if (settings.closed_date === clock.date) return 'closed_today'
  if (settings.paused) return 'paused'
  const day = (settings.hours || DEFAULT_SETTINGS.hours)[clock.weekday]
  const open = toMinutes(day?.open)
  const close = toMinutes(day?.close)
  if (open === null || close === null) return 'outside_hours'
  if (clock.minutes < open || clock.minutes >= close - settings.stop_before_close_min) return 'outside_hours'
  return 'open'
}

export const currentDelay = (settings, clock) => (settings.delay_date === clock.date ? settings.delay_minutes : 0)

// Seat everyone ahead on whichever chair frees up first; return when the next chair is free.
export function estimateWait({ tickets, chairs, delay = 0, now = Date.now() }) {
  const free = Array(Math.max(1, chairs)).fill(0)
  const seat = (minutes) => {
    const i = free.indexOf(Math.min(...free))
    free[i] += minutes
  }
  const rank = { in_service: 0, called: 1, waiting: 2 }
  const ordered = tickets.filter(t => t.status in rank)
    .sort((a, b) => rank[a.status] - rank[b.status] || a.seq - b.seq)
  for (const t of ordered) {
    let minutes = t.duration_min
    if (t.status === 'in_service') {
      const elapsed = (now - new Date(t.started_at).getTime()) / 60000
      minutes = Math.max(5, t.duration_min - elapsed) // running over still counts a little
    }
    for (let i = 0; i < t.party_size; i++) seat(minutes)
  }
  const wait = Math.min(...free) + delay
  const low = Math.floor((wait * 0.85) / 5) * 5
  const high = Math.ceil((wait * 1.15) / 5) * 5
  return { low, high: Math.max(high, low + 10) }
}

export const peopleIn = (tickets) =>
  tickets.filter(t => t.status === 'waiting' || t.status === 'called').reduce((n, t) => n + t.party_size, 0)

export function serviceList(biz) {
  return (Array.isArray(biz?.services) ? biz.services : [])
    .map(s => (typeof s === 'string' ? { name: s, duration_min: 30 } : { name: s?.name || '', duration_min: Number(s?.duration_min) || 30 }))
    .filter(s => s.name)
}

// Everything the server needs about one shop's line.
export async function loadLine(supabaseAdmin, stylistId) {
  const [stylist, biz, settings] = await Promise.all([
    supabaseAdmin.from('stylists').select('id, name').eq('id', stylistId).maybeSingle(),
    supabaseAdmin.from('business_settings').select('business_name, timezone, services, max_concurrent_bookings').eq('stylist_id', stylistId).maybeSingle(),
    supabaseAdmin.from('queue_settings').select('*').eq('stylist_id', stylistId).maybeSingle(),
  ])
  for (const r of [stylist, biz, settings]) if (r.error) throw r.error
  if (!stylist.data) return null

  const config = { ...DEFAULT_SETTINGS, ...(settings.data || {}) }
  const clock = shopClock(biz.data?.timezone || 'America/New_York')
  const { data: tickets, error } = await supabaseAdmin.from('queue_tickets').select('*')
    .eq('stylist_id', stylistId).eq('queue_date', clock.date).order('seq')
  if (error) throw error

  return {
    stylist: stylist.data, biz: biz.data, settings: config, clock, tickets: tickets || [],
    businessName: biz.data?.business_name || stylist.data.name || '',
    services: serviceList(biz.data),
    chairs: config.chairs || Math.max(1, Number(biz.data?.max_concurrent_bookings) || 1),
    delay: currentDelay(config, clock),
    state: lineState(config, clock),
  }
}

export function joinLine(supabaseAdmin, line, { name, phone, serviceNames, party, source, max }) {
  const chosen = line.services.filter(s => serviceNames.includes(s.name))
  const duration = chosen.reduce((n, s) => n + s.duration_min, 0) || 30
  return supabaseAdmin.rpc('queue_join', {
    p_stylist: line.stylist.id, p_date: line.clock.date,
    p_name: sanitizeForPrompt(name, 40), p_phone: phone,
    p_service: chosen.map(s => s.name).join(' + ') || null,
    p_party: Math.min(Math.max(Math.round(Number(party)) || 1, 1), 6),
    p_duration: duration, p_source: source, p_max: max,
  })
}

// Fixed wording for the AI chat. The model never writes the estimate and never joins anyone.
const WAIT_RE = /(how long.{0,40}\b(wait|line|queue)\b|\bwait(ing)? ?time\b|\bwalk[- ]?ins?\b|\b(the|a) (line|queue)\b(?![- ]?up)|how many.{0,20}\b(waiting|ahead|in line)\b)/i

export async function waitReply(supabaseAdmin, stylistId, message) {
  if (!WAIT_RE.test(message)) return null
  let line
  try {
    line = await loadLine(supabaseAdmin, stylistId)
  } catch (err) {
    console.error('Wait-time lookup failed:', err)
    return null
  }
  if (!line || line.state === 'off') return null
  if (line.state !== 'open') {
    return { reply: "The walk-in line isn't taking new people right now. Please call the shop or request an appointment.", queue: null }
  }
  const waiting = peopleIn(line.tickets)
  const { low, high } = estimateWait({ tickets: line.tickets, chairs: line.chairs, delay: line.delay })
  return {
    reply: `There ${waiting === 1 ? 'is 1 person' : `are ${waiting} people`} waiting. The wait is about ${low}–${high} minutes. This is only an estimate and may change; booked appointments go first.`,
    queue: { allowRemote: line.settings.allow_remote },
  }
}

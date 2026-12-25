// Display-only waiting time: derive it from the ticket's original join timestamp.
// `now` is updated by the page clock, so no extra database reads are needed.
const WAITING_STATUSES = new Set(['waiting', 'called'])

export function formatWaitingTime(ticket, now = Date.now()) {
  if (!ticket || !WAITING_STATUSES.has(ticket.status) || typeof ticket.created_at !== 'string' || !Number.isFinite(now)) return '—'
  const joinedAt = Date.parse(ticket.created_at)
  if (!Number.isFinite(joinedAt)) return '—'
  const elapsedMinutes = Math.floor(Math.max(0, now - joinedAt) / 60000)
  return `${elapsedMinutes} min`
}

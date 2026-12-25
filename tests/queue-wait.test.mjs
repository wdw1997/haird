import test from 'node:test'
import assert from 'node:assert/strict'
import { formatWaitingTime } from '../lib/queue-wait.mjs'

const joinedAt = '2026-12-24T12:00:00.000Z'
const joinedMs = Date.parse(joinedAt)
const minutesLater = (minutes) => joinedMs + minutes * 60000
const ticket = (status, ...args) => ({
  status,
  created_at: args.length ? args[0] : joinedAt,
  ...(args[1] || {}),
})

test('a new Waiting ticket starts at 0 min and counts complete elapsed minutes', () => {
  assert.equal(formatWaitingTime(ticket('waiting'), minutesLater(0)), '0 min')
  assert.equal(formatWaitingTime(ticket('waiting'), minutesLater(2)), '2 min')
  assert.equal(formatWaitingTime(ticket('waiting'), minutesLater(5)), '5 min')
  assert.equal(formatWaitingTime(ticket('waiting'), minutesLater(5) + 59999), '5 min')
  assert.equal(formatWaitingTime(ticket('waiting'), minutesLater(6)), '6 min')
})

test('Called keeps counting from created_at, not from called_at', () => {
  const called = ticket('called', joinedAt, { called_at: new Date(minutesLater(20)).toISOString() })
  assert.equal(formatWaitingTime(called, minutesLater(25)), '25 min')
  assert.equal(formatWaitingTime(called, minutesLater(26)), '26 min')
})

test('changing Waiting to Called does not reset the wait', () => {
  const waiting = ticket('waiting')
  const called = ticket('called', joinedAt, { called_at: new Date(minutesLater(5)).toISOString() })
  assert.equal(formatWaitingTime(waiting, minutesLater(5)), formatWaitingTime(called, minutesLater(5)))
  assert.equal(formatWaitingTime(called, minutesLater(5)), '5 min')
})

test('In the chair, Skipped and unknown states show an em dash', () => {
  for (const status of ['in_service', 'skipped', 'done', 'left', 'unknown', undefined]) {
    assert.equal(formatWaitingTime(ticket(status), minutesLater(25)), '—')
  }
})

test('missing, empty, null or invalid created_at never produces NaN or Invalid Date', () => {
  for (const createdAt of [undefined, null, '', 'not-a-date', 0, {}, []]) {
    for (const status of ['waiting', 'called', 'in_service']) {
      const result = formatWaitingTime(ticket(status, createdAt), minutesLater(25))
      assert.equal(result, '—')
      assert.doesNotMatch(result, /NaN|Invalid Date/)
    }
  }
  assert.equal(formatWaitingTime(ticket('waiting', joinedAt), NaN), '—')
  assert.equal(formatWaitingTime(ticket('waiting', joinedAt), Infinity), '—')
})

test('reloading recomputes from created_at and elapsed time is independent of previous calls', () => {
  const waiting = ticket('waiting')
  assert.equal(formatWaitingTime(waiting, minutesLater(2)), '2 min')
  assert.equal(formatWaitingTime(waiting, minutesLater(8)), '8 min')
  assert.equal(formatWaitingTime(waiting, minutesLater(8)), '8 min')
})

test('a timestamp slightly ahead of the browser clock is clamped to 0 min', () => {
  assert.equal(formatWaitingTime(ticket('waiting'), joinedMs - 30000), '0 min')
})

test('timezone offsets in database timestamps are parsed as absolute instants', () => {
  assert.equal(formatWaitingTime(ticket('waiting', '2026-12-24T20:00:00+08:00'), Date.parse('2026-12-24T12:05:00.000Z')), '5 min')
})

test('no ticket means a safe placeholder', () => {
  assert.equal(formatWaitingTime(null, minutesLater(5)), '—')
  assert.equal(formatWaitingTime(undefined, minutesLater(5)), '—')
})

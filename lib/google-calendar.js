import { google } from 'googleapis'
import { getSupabaseAdmin } from './supabase-admin'
import { sendEmail } from './resend-client'

async function getAuthedClient(stylistId) {
  const supabaseAdmin = getSupabaseAdmin()
  const { data: refreshToken, error } = await supabaseAdmin.rpc('decrypt_stylist_token', {
    p_stylist_id: stylistId,
    p_key: process.env.TOKEN_ENCRYPTION_KEY,
  })
  if (error) {
    console.error('decrypt_stylist_token RPC failed for stylist', stylistId, ':', JSON.stringify(error))
    return null
  }
  if (!refreshToken) {
    console.error('decrypt_stylist_token returned an empty token for stylist', stylistId)
    return null
  }

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  )
  oauth2Client.setCredentials({ refresh_token: refreshToken })
  return oauth2Client
}

function isPermanentAuthError(err) {
  const code = err?.response?.data?.error || err?.errors?.[0]?.reason || ''
  return code === 'invalid_grant' || err?.message?.includes('invalid_grant')
}

// Google says the token lacks the calendar permission (the owner unticked it on the consent screen).
function isPermissionError(err) {
  const reasons = [
    err?.errors?.[0]?.reason,
    err?.response?.data?.error?.errors?.[0]?.reason,
    err?.response?.data?.error?.details?.[0]?.reason,
  ]
  return reasons.includes('insufficientPermissions')
    || reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    || /insufficient (authentication scopes|permission)/i.test(String(err?.message || ''))
}

// true = access is gone for good: the calendar was disconnected and the owner was told.
async function handleCalendarAccessLoss(err, stylistId) {
  const permission = isPermissionError(err)
  if (!permission && !isPermanentAuthError(err)) return false
  await disconnectAndNotify(stylistId, permission ? 'permission' : 'revoked')
  return true
}

export async function disconnectAndNotify(stylistId, reason = 'revoked') {
  const supabaseAdmin = getSupabaseAdmin()
  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('name, email').eq('id', stylistId).maybeSingle()

  await supabaseAdmin
    .from('stylists')
    .update({ google_cal_refresh_token_encrypted: null })
    .eq('id', stylistId)

  if (stylist?.email) {
    await sendEmail({
      to: stylist.email,
      subject: '⚠️ Your Google Calendar disconnected',
      html: `<p>Hi ${stylist.name || 'there'},</p>
        <p>${reason === 'permission' ? 'Google did not give Veloceia permission to view and edit your calendar events (the calendar boxes were not ticked on the Google screen), so the connection could not be used.' : 'Your Google Calendar connection has expired or been revoked.'} Your AI assistant can no longer check your real availability or add new bookings to your calendar until you reconnect it.</p>
        <p><a href="${process.env.NEXT_PUBLIC_APP_URL}">Reconnect your calendar</a> — it only takes a few seconds. On the Google screen, tick <strong>Select all</strong> (both calendar options) before pressing Continue.</p>
        <p style="color:#888;font-size:12px;">In the meantime, appointment requests are still being collected and shown in your Settings page, they just won't be checked against your calendar automatically.</p>`,
    })
  }
}

// 把 "YYYY-MM-DD" 全天事件的起訖日按沙龍時區換算出 UTC 毫秒數，避免被當成 UTC 零點錯位
function allDayDateToUtcMs(dateStr, timeZone) {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  const pad = (n) => String(n).padStart(2, '0')
  const iso = zonedTimeToUtcISO(`${y}-${pad(m)}-${pad(d)}`, '00:00', timeZone)
  return new Date(iso).getTime()
}

function normalizeEventInterval(ev, timeZone) {
  if (ev?.start?.dateTime && ev?.end?.dateTime) {
    const startMs = new Date(ev.start.dateTime).getTime()
    const endMs = new Date(ev.end.dateTime).getTime()
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }
    }
  }
  if (ev?.start?.date && ev?.end?.date) {
    const startMs = allDayDateToUtcMs(ev.start.date, timeZone)
    const endMs = allDayDateToUtcMs(ev.end.date, timeZone)
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }
    }
  }
  return null
}

// 單一併發（maxConcurrent === 1）時走最輕量的 free/busy 介面
export async function getFreeBusy(stylistId, timeMinISO, timeMaxISO) {
  const auth = await getAuthedClient(stylistId)
  if (!auth) return null
  try {
    const calendar = google.calendar({ version: 'v3', auth })
    const result = await calendar.freebusy.query({
      requestBody: { timeMin: timeMinISO, timeMax: timeMaxISO, items: [{ id: 'primary' }] },
    })
    return result.data.calendars?.primary?.busy || []
  } catch (err) {
    if (await handleCalendarAccessLoss(err, stylistId)) {
      return null
    }
    throw err
  }
}

// 多併發（maxConcurrent > 1）時走分頁 events.list，排除已取消、空闲(transparent)與外出(outOfOffice)
export async function getBusyEvents(stylistId, timeMinISO, timeMaxISO, timeZone = 'America/New_York') {
  const auth = await getAuthedClient(stylistId)
  if (!auth) return null
  try {
    const calendar = google.calendar({ version: 'v3', auth })
    const intervals = []
    let pageToken = undefined

    do {
      const result = await calendar.events.list({
        calendarId: 'primary',
        timeMin: timeMinISO,
        timeMax: timeMaxISO,
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: 250,
        pageToken,
      })

      for (const ev of result.data.items || []) {
        if (ev.status === 'cancelled') continue
        if (ev.transparency === 'transparent') continue
        if (ev.eventType === 'outOfOffice') continue

        // 若與會者裡有本人且明確 declined，則不視為佔用
        const attendees = Array.isArray(ev.attendees) ? ev.attendees : []
        const selfDeclined = attendees.some(a => a.self && a.responseStatus === 'declined')
        if (selfDeclined) continue

        const normalized = normalizeEventInterval(ev, timeZone)
        if (normalized) intervals.push(normalized)
      }

      pageToken = result.data.nextPageToken
    } while (pageToken)

    return intervals
  } catch (err) {
    if (await handleCalendarAccessLoss(err, stylistId)) {
      return null
    }
    throw err
  }
}

export async function getAvailabilitySlots(
  stylistId,
  timeMinISO,
  timeMaxISO,
  maxConcurrent = 1,
  timeZone = 'America/New_York'
) {
  const limit = Math.max(1, Number(maxConcurrent) || 1)
  if (limit > 1) {
    return getBusyEvents(stylistId, timeMinISO, timeMaxISO, timeZone)
  }
  return getFreeBusy(stylistId, timeMinISO, timeMaxISO)
}

export function countOverlaps(busyList, startISO, endISO) {
  if (!busyList) return 0
  const start = new Date(startISO).getTime()
  const end = new Date(endISO).getTime()
  return busyList.filter((b) => {
    const bStart = new Date(b.start).getTime()
    const bEnd = new Date(b.end).getTime()
    return Number.isFinite(bStart) && Number.isFinite(bEnd) && start < bEnd && end > bStart
  }).length
}

export function isSlotFree(busyList, startISO, endISO, maxConcurrent = 1) {
  if (!busyList) return true
  const limit = Math.max(1, Number(maxConcurrent) || 1)
  return countOverlaps(busyList, startISO, endISO) < limit
}

export async function createCalendarEvent(stylistId, { summary, description, startISO, endISO, timeZone }) {
  const auth = await getAuthedClient(stylistId)
  if (!auth) throw new Error('未連接Google日历或授权已失效')
  try {
    const calendar = google.calendar({ version: 'v3', auth })
    const result = await calendar.events.insert({
      calendarId: 'primary',
      requestBody: {
        summary,
        description,
        start: { dateTime: startISO, timeZone },
        end: { dateTime: endISO, timeZone },
      },
    })
    return result.data
  } catch (err) {
    if (await handleCalendarAccessLoss(err, stylistId)) {
      throw new Error('未连接Google日历或授权已失效')
    }
    throw err
  }
}

// Returns true when the event is gone afterwards (deleted now, or already gone),
// false when the calendar could not be reached (not connected / access revoked).
// Other errors are thrown. Existing callers ignore the return value.
export async function deleteCalendarEvent(stylistId, eventId) {
  if (!eventId) return true
  const auth = await getAuthedClient(stylistId)
  if (!auth) return false
  try {
    const calendar = google.calendar({ version: 'v3', auth })
    await calendar.events.delete({
      calendarId: 'primary',
      eventId,
    })
    return true
  } catch (err) {
    if (err?.code === 404 || err?.response?.status === 404 || err?.code === 410 || err?.response?.status === 410) {
      return true
    }
    if (await handleCalendarAccessLoss(err, stylistId)) {
      return false
    }
    throw err
  }
}

// Which of these stored Google event ids still exist on the primary calendar?
// Returns { [eventId]: 'exists' | 'missing' | 'unknown' }. Anything other than a
// clear "not found / cancelled" answer is 'unknown', so a Google hiccup never
// makes a booking look deleted.
export async function getCalendarEventStates(stylistId, eventIds) {
  const result = {}
  const ids = [...new Set((eventIds || []).filter(Boolean))]
  if (!ids.length) return result
  const auth = await getAuthedClient(stylistId)
  if (!auth) { ids.forEach((id) => { result[id] = 'unknown' }); return result }
  const calendar = google.calendar({ version: 'v3', auth })
  await Promise.all(ids.map(async (id) => {
    try {
      const { data } = await calendar.events.get({ calendarId: 'primary', eventId: id })
      result[id] = data?.status === 'cancelled' ? 'missing' : 'exists'
    } catch (err) {
      const code = err?.code || err?.response?.status
      result[id] = code === 404 || code === 410 ? 'missing' : 'unknown'
    }
  }))
  return result
}

export function zonedTimeToUtcISO(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm] = timeStr.split(':').map(Number)
  const asUTC = Date.UTC(y, m - 1, d, hh, mm)
  const tzDate = new Date(asUTC)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(tzDate)
  const tzOffsetStr = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+0'
  const match = tzOffsetStr.match(/GMT([+-]\d+)(?::(\d+))?/)
  const offsetHours = match ? parseInt(match[1], 10) : 0
  const offsetMinutes = match && match[2] ? parseInt(match[2], 10) : 0
  const sign = offsetHours < 0 ? -1 : 1
  const offsetMillis = (offsetHours * 60 + sign * offsetMinutes) * 60000
  return new Date(asUTC - offsetMillis).toISOString()
}

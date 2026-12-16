'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase-client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'

const TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern (New York)' },
  { value: 'America/Chicago', label: 'Central (Chicago)' },
  { value: 'America/Denver', label: 'Mountain (Denver)' },
  { value: 'America/Los_Angeles', label: 'Pacific (Los Angeles)' },
  { value: 'Asia/Shanghai', label: 'China (Shanghai)' },
]

function utcToZonedParts(iso, timeZone) {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  if (isNaN(d.getTime())) return { date: '', time: '' }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d)
  const get = (type) => parts.find(p => p.type === type)?.value || ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

const pad2 = (n) => String(n).padStart(2, '0')
function buildDateOptions(days = 120) {
  const out = []
  const start = new Date()
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    out.push({
      value: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    })
  }
  return out
}
function buildTimeOptions() {
  const out = []
  for (let mins = 7 * 60; mins <= 21 * 60; mins += 15) {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    out.push({ value: `${pad2(h)}:${pad2(m)}`, label: `${((h + 11) % 12) + 1}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}` })
  }
  return out
}
const APPT_DATE_OPTIONS = buildDateOptions()
const APPT_TIME_OPTIONS = buildTimeOptions()

const TABS = [
  { id: 'bookings', label: 'Bookings', dot: 'bg-brass' },
  { id: 'details', label: 'Salon Details', dot: 'bg-oxblood' },
  { id: 'connections', label: 'Connections', dot: 'bg-sage' },
  { id: 'tools', label: 'Tools', dot: 'bg-brass' },
]

const input = 'w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-[15px] text-ink placeholder:text-mute/60 outline-none transition focus:border-oxblood focus:ring-2 focus:ring-oxblood/10'
const label = 'block text-[13px] font-medium text-ink/85 mb-1.5'
const helper = 'text-[12.5px] text-mute leading-relaxed'
const sectionTitle = 'font-display text-[16px] font-semibold text-ink'
const primaryBtn = 'inline-flex items-center justify-center gap-2 rounded-lg bg-oxblood px-5 py-2.5 text-[14px] font-semibold text-porcelain shadow-sm transition hover:bg-oxblood-dark active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none'
const ghostBtn = 'inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink transition hover:bg-porcelain'
const card = 'rounded-xl border border-line bg-white p-5'

const SERVICE_CHIPS = ['Haircut', 'Color', 'Highlights', 'Blowout', 'Cut & Style']
const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120, 150, 180]

function parseBusinessHours(raw) {
  if (!raw) return ''
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return ''
    try {
      const parsed = JSON.parse(trimmed)
      return parseBusinessHours(parsed)
    } catch {
      return raw
    }
  }
  if (typeof raw === 'object' && raw.text != null) {
    return parseBusinessHours(raw.text)
  }
  return ''
}

function normalizeServicesForForm(rawServices) {
  if (!Array.isArray(rawServices) || rawServices.length === 0) {
    return [{ name: '', price: '', duration_min: 60, max_concurrent: '' }]
  }
  return rawServices.map((s) => {
    const rawName = typeof s?.name === 'string' ? s.name.trim() : ''
    const cleanName = rawName.toLowerCase() === 'null' ? '' : rawName
    const rawPrice = s?.price
    const cleanPrice =
      rawPrice === null || rawPrice === undefined || String(rawPrice).trim() === '' || String(rawPrice).toLowerCase() === 'null'
        ? ''
        : String(rawPrice)
    const durNum = Number(s?.duration_min)
    const cleanDur = Number.isFinite(durNum) && durNum > 0 ? durNum : 60
    return { name: cleanName, price: cleanPrice, duration_min: cleanDur, max_concurrent: s?.max_concurrent == null ? '' : String(s.max_concurrent) }
  })
}

function SettingsContent() {
  const searchParams = useSearchParams()
  const [activeTab, setActiveTab] = useState('bookings')
  const [stylistId, setStylistId] = useState(null)
  const [form, setForm] = useState({
    business_name: '', address: '', contact_phone: '',
    business_hours_text: '', services_text: '',
    booking_mode: 'ai_collect_manual_confirm', min_advance_hours: 24,
    max_concurrent_bookings: 1,
    cancellation_policy: '', available_slots_text: '',
    tone: 'friendly', use_emoji: false,
    timezone: 'America/New_York',
  })
  const [services, setServices] = useState([{ name: '', price: '', duration_min: 60, max_concurrent: '' }])
  const [focusServiceIdx, setFocusServiceIdx] = useState(null)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [status, setStatus] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const [planType, setPlanType] = useState('free')
  const [isCalendarConnected, setIsCalendarConnected] = useState(false)

  const [calendarEvents, setCalendarEvents] = useState([])
  const [loadingCalendar, setLoadingCalendar] = useState(false)
  const [calendarError, setCalendarError] = useState('')

  const [apptForm, setApptForm] = useState({ clientName: '', phone: '', date: '', time: '', duration: 60, service: '', notes: '' })
  const [apptStatus, setApptStatus] = useState('')

  const [pendingRequests, setPendingRequests] = useState([])
  const [upcoming, setUpcoming] = useState([])
  const [cancellingId, setCancellingId] = useState(null)
  const [showAllUpcoming, setShowAllUpcoming] = useState(false)
  const [manualTimes, setManualTimes] = useState({})
  const [conflicts, setConflicts] = useState({})

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: stylist } = await supabase.from('stylists').select('id, plan_type, google_cal_refresh_token_encrypted').eq('auth_user_id', user.id).maybeSingle()
      if (!stylist) return
      setStylistId(stylist.id)
      setPlanType(stylist.plan_type || 'free')
      setIsCalendarConnected(!!stylist.google_cal_refresh_token_encrypted)

      const { data: biz } = await supabase.from('business_settings').select('*').eq('stylist_id', stylist.id).maybeSingle()
      if (biz) {
        setForm({
          business_name: biz.business_name || '',
          address: biz.address || '',
          contact_phone: biz.contact_phone || '',
          business_hours_text: parseBusinessHours(biz.business_hours),
          services_text: '',
          booking_mode: biz.booking_mode || 'ai_collect_manual_confirm',
          min_advance_hours: biz.min_advance_hours || 24,
          max_concurrent_bookings: Math.max(1, Number(biz.max_concurrent_bookings) || 1),
          cancellation_policy: biz.cancellation_policy || '',
          available_slots_text: biz.available_slots_text || '',
          tone: biz.tone || 'friendly',
          use_emoji: biz.use_emoji || false,
          timezone: biz.timezone || 'America/New_York',
        })
        setServices(normalizeServicesForForm(biz.services))
      }
      setSettingsLoaded(true)

      const { data: requests } = await supabase
        .from('appointment_requests').select('*').eq('stylist_id', stylist.id).eq('status', 'pending')
        .order('created_at', { ascending: false })
      setPendingRequests(requests || [])
      loadUpcoming()

      const tz = biz?.timezone || 'America/New_York'
      const initialManual = {}
      ;(requests || []).forEach(r => {
        if (r.requested_start) {
          const { date, time } = utcToZonedParts(r.requested_start, tz)
          const duration = r.requested_end
            ? Math.max(5, Math.round((new Date(r.requested_end) - new Date(r.requested_start)) / 60000))
            : 60
          initialManual[r.id] = { date, time, duration }
        } else {
          initialManual[r.id] = { date: '', time: '', duration: 60 }
        }
      })
      setManualTimes(initialManual)
    })()
  }, [])

  const handleConnectGoogle = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const res = await fetch('/api/google/auth', { headers: { Authorization: `Bearer ${session.access_token}` } })
    const data = await res.json()
    if (data.url) window.location.href = data.url
    else alert(data.error || 'Connection failed')
  }

  const updateService = (index, patch) => {
    setServices(prev => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)))
  }

  const addService = (name = '') => {
    setServices(prev => {
      if (prev.length === 1 && !prev[0].name.trim() && String(prev[0].price).trim() === '') {
        if (!name) setFocusServiceIdx(0)
        return [{ name, price: '', duration_min: 60, max_concurrent: '' }]
      }
      if (!name) setFocusServiceIdx(prev.length)
      return [...prev, { name, price: '', duration_min: 60, max_concurrent: '' }]
    })
  }

  const removeService = (index) => {
    setServices(prev =>
      prev.length === 1 ? [{ name: '', price: '', duration_min: 60, max_concurrent: '' }] : prev.filter((_, idx) => idx !== index)
    )
  }

  const handleSave = async () => {
    setStatus('Saving...')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setStatus('Please log in first'); return }
    const { data: stylist } = await supabase.from('stylists').select('id').eq('auth_user_id', user.id).maybeSingle()
    if (!stylist) { setStatus('Error: stylist profile not found'); return }

    const cleanedRows = services.filter(
      s => s.name.trim() || String(s.price).trim() !== ''
    )
    const cleanedServices = []
    for (const s of cleanedRows) {
      const name = s.name.trim()
      if (!name) {
        setStatus('Error: each service needs a name.')
        return
      }
      const priceRaw = String(s.price).trim()
      const priceNum = priceRaw === '' ? 0 : Number(priceRaw)
      if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 100000) {
        setStatus(`Error: invalid price for "${name}".`)
        return
      }
      const durNum = Number(s.duration_min)
      const durationMin = Number.isInteger(durNum) && durNum >= 5 && durNum <= 600 ? durNum : 60
      cleanedServices.push({
        name,
        price: Math.round(priceNum * 100) / 100,
        duration_min: durationMin,
        max_concurrent: null,
      })
    }

    const cleanHoursText = parseBusinessHours(form.business_hours_text).trim()
    const cleanMaxConcurrent = Math.min(20, Math.max(1, Math.floor(Number(form.max_concurrent_bookings) || 1)))

    const { error } = await supabase.from('business_settings').upsert({
      stylist_id: stylist.id,
      business_name: form.business_name.trim(),
      address: form.address.trim(),
      contact_phone: form.contact_phone.trim(),
      business_hours: { text: cleanHoursText },
      services: cleanedServices,
      booking_mode: form.booking_mode,
      min_advance_hours: Number(form.min_advance_hours) || 24,
      max_concurrent_bookings: cleanMaxConcurrent,
      cancellation_policy: form.cancellation_policy,
      available_slots_text: form.available_slots_text,
      tone: form.tone,
      use_emoji: form.use_emoji,
      timezone: form.timezone,
      updated_at: new Date().toISOString(),
    })
    setStatus(error ? 'Save failed: ' + error.message : 'Saved successfully!')
  }

  const fetchCalendar = async () => {
    setLoadingCalendar(true)
    setCalendarError('')
    setCalendarEvents([])
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setCalendarError('Please log in first'); return }
      const res = await fetch('/api/calendar', { headers: { Authorization: `Bearer ${session.access_token}` } })
      const data = await res.json()
      if (!res.ok || data.error) { setCalendarError(data.error || 'Failed to load calendar. Please try again later.'); return }
      setCalendarEvents(data.events || [])
    } catch (err) {
      setCalendarError('Network error. Please check your connection and try again.')
    } finally {
      setLoadingCalendar(false)
    }
  }

  const handleAddAppointment = async (overrideConflict = false) => {
    setApptStatus('Submitting...')
    if (!apptForm.date || !apptForm.time) { setApptStatus('Please choose a date and time.'); return }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setApptStatus('Please log in first.'); return }

      const res = await fetch('/api/appointments/manual', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...apptForm, duration: Number(apptForm.duration) || 60, overrideConflict }),
      })
      const data = await res.json()

      if (res.status === 409 && data.hasConflict) {
        if (window.confirm('This time overlaps with an existing appointment on your calendar. Add it anyway?')) {
          return handleAddAppointment(true)
        }
        setApptStatus('Not added — pick another time.')
        return
      }
      if (!res.ok || data.error) { setApptStatus('❌ ' + (data.error || 'Failed to add')); return }

      setApptStatus(data.savedClient ? '✅ Added to your calendar and saved to your client list.' : '✅ Added to your calendar.')
      setApptForm({ clientName: '', phone: '', date: '', time: '', duration: 60, service: '', notes: '' })
    } catch (err) {
      setApptStatus('❌ Network error')
    }
  }

  // Confirmed bookings that are still ahead (with a flag for events the owner
  // deleted straight in Google Calendar).
  const loadUpcoming = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/appointments/upcoming', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      const data = await res.json()
      if (res.ok) setUpcoming(data.bookings || [])
    } catch (err) {
      console.error('Could not load upcoming bookings:', err)
    }
  }

  const handleCancelBooking = async (booking) => {
    const who = booking.customer_name || booking.phone_number
    const willText = booking.sms_consent
    const question = willText
      ? `Cancel ${who}'s booking and send them a text message?`
      : `Cancel ${who}'s booking? They did not agree to text messages, so you will need to tell them yourself.`
    if (!window.confirm(question)) return

    setCancellingId(booking.id)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/appointments/cancel-by-owner', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: booking.id, notifyCustomer: true }),
      })
      const data = await res.json()
      if (!res.ok) { alert(data.error || 'Could not cancel this booking.'); return }

      const notes = []
      if (data.calendar === 'failed') notes.push('the Google Calendar event could not be removed, so please delete it there yourself')
      if (data.sms && !data.sms.sent && data.sms.reason !== 'skipped') {
        notes.push({
          no_consent: `${who} didn't agree to text messages, so no text was sent — please tell them yourself`,
          not_configured: 'texting is not set up on the platform yet — please tell the customer yourself',
          opted_out: `${who} opted out of texts — please tell them yourself`,
          invalid_number: `${who} does not have a valid US mobile number — please contact them yourself`,
          send_failed: `the text to ${who} could not be delivered — please tell them yourself`,
          quota_exceeded: 'your confirmation-text allowance is used up — please tell the customer yourself',
        }[data.sms.reason] || 'no text was sent to the customer')
      }
      if (notes.length) alert(`Booking cancelled, but ${notes.join('; and ')}.`)
      setUpcoming(prev => prev.filter(b => b.id !== booking.id))
    } finally {
      setCancellingId(null)
    }
  }

  const handleConfirmRequest = async (requestId, action, force = false) => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return

    const manual = manualTimes[requestId]
    const res = await fetch('/api/appointments/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId, action,
        manualDate: manual?.date || undefined,
        manualTime: manual?.time || undefined,
        manualDurationMin: manual?.duration || undefined,
        overrideConflict: force,
      }),
    })
    const data = await res.json()
    if (data.needsManualTime) {
      setManualTimes(prev => ({ ...prev, [requestId]: prev[requestId] || { date: '', time: '' } }))
      return
    }
    if (data.hasConflict) {
      setConflicts(prev => ({ ...prev, [requestId]: true }))
      return
    }
    if (data.error) { alert(data.error); return }
    if (data.sms && !data.sms.sent && data.sms.reason !== 'disabled') {
      const phone = pendingRequests.find(r => r.id === requestId)?.phone_number || 'the customer'
      const why = {
        no_consent: `${phone} didn't agree to text messages (for example a callback request), so no text was sent — please tell them yourself.`,
        not_configured: `no text was sent because texting isn't set up on the platform yet — please let ${phone} know yourself.`,
        opted_out: `no text was sent because ${phone} opted out of texts — please let them know yourself.`,
        invalid_number: `no text was sent because ${phone} isn't a valid mobile number — please contact them yourself.`,
        send_failed: `the text to ${phone} couldn't be delivered — please let them know yourself.`,
        quota_exceeded: `no text was sent because your confirmation-text allowance is used up (or your trial has ended) — please let ${phone} know yourself, or top up / upgrade.`,
      }[data.sms.reason] || 'no text was sent to the customer.'
      alert(`${action === 'confirm' ? 'Appointment confirmed' : 'Request declined'}, but ${why}`)
    }
    setPendingRequests(prev => prev.filter(r => r.id !== requestId))
    setManualTimes(prev => { const next = { ...prev }; delete next[requestId]; return next })
    setConflicts(prev => { const next = { ...prev }; delete next[requestId]; return next })
    loadUpcoming()
  }

  const formatEventTime = (value) => {
    if (!value) return ''
    const d = new Date(value)
    if (isNaN(d.getTime())) return value
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  const timesOverlap = (a, b) => {
    if (!a?.date || !a?.time || !b?.date || !b?.time) return false
    const aStart = new Date(`${a.date}T${a.time}`).getTime()
    const aEnd = aStart + (a.duration || 60) * 60000
    const bStart = new Date(`${b.date}T${b.time}`).getTime()
    const bEnd = bStart + (b.duration || 60) * 60000
    return aStart < bEnd && bStart < aEnd
  }

  const maxConcurrentSetting = Math.max(1, Number(form.max_concurrent_bookings) || 1)
  const overlapCounts = {}
  pendingRequests.forEach(r => {
    overlapCounts[r.id] = pendingRequests.filter(
      other => other.id !== r.id && timesOverlap(manualTimes[r.id], manualTimes[other.id])
    ).length
  })

  const hasServices = services.some(s => s.name.trim().length > 0)
  const bookingUrl = stylistId && typeof window !== 'undefined' ? `${window.location.origin}/book/${stylistId}` : ''

  return (
    <div className="min-h-screen bg-porcelain">
      <div className="mx-auto max-w-2xl px-5 py-10 md:py-14">

        {/* Header */}
        <div className="mb-8 flex items-start justify-between">
          <div>
            <Link href="/" className="text-[13px] text-mute hover:text-ink transition mb-3 inline-block">
              &larr; Back to Home
            </Link>
            <h1 className="font-display text-[28px] font-semibold text-ink tracking-tight">Business Settings</h1>
          </div>
          <span className={`mt-1 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${planType === 'free' ? 'bg-ink/5 text-mute' : 'bg-oxblood/10 text-oxblood'}`}>
            {planType}
          </span>
        </div>

        {/* Swatch tabs */}
        <div className="rounded-t-2xl bg-ink px-2 pt-2">
          <div className="flex items-end gap-1">
            {TABS.map(tab => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center gap-2 rounded-t-xl px-4 py-3 text-[13.5px] transition
                    ${active ? 'bg-porcelain text-ink -mb-px z-10' : 'text-porcelain/60 hover:text-porcelain hover:bg-white/5'}`}
                >
                  <span className={`h-2 w-2 rounded-full ${tab.dot}`} />
                  <span className="font-display font-semibold">{tab.label}</span>
                  {tab.id === 'bookings' && pendingRequests.length > 0 && (
                    <span className="rounded-full bg-oxblood px-1.5 text-[11px] font-semibold leading-5 text-white">{pendingRequests.length}</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Content card */}
        <div className="rounded-b-2xl rounded-tr-2xl border border-line bg-porcelain p-5 md:p-7">

          {activeTab === 'bookings' && (
            <div className="space-y-5">
        {/* Pending requests */}
        {pendingRequests.length > 0 && (
          <div className="rounded-xl border border-oxblood/25 bg-oxblood/5 p-5">
            <h2 className="font-display text-[15px] font-semibold text-oxblood mb-3">
              ⏳ Pending Appointment Requests ({pendingRequests.length})
            </h2>
            <div className="space-y-2">
              {pendingRequests.map(r => {
                const otherOverlaps = overlapCounts[r.id] || 0
                const exceedsPendingCapacity = otherOverlaps >= maxConcurrentSetting
                return (
                  <div key={r.id} className={`rounded-lg bg-white border p-3.5 text-[13px] ${exceedsPendingCapacity ? 'border-brass' : 'border-line'}`}>
                    {exceedsPendingCapacity && (
                      <div className="mb-2.5 rounded-md bg-brass/10 border border-brass/30 px-2.5 py-2 text-[12px] text-ink">
                        ⚠️ Overlaps with {otherOverlaps} other pending request{otherOverlaps > 1 ? 's' : ''} (current concurrent setting: {maxConcurrentSetting}; approximate check). Confirming more than {maxConcurrentSetting} for the same time may exceed your capacity.
                      </div>
                    )}
                    {r.source === 'callback' && (
                      <div className="mb-1.5 inline-block rounded-md bg-brass/10 border border-brass/30 px-2 py-0.5 text-[11.5px] font-semibold text-ink">
                        📞 Callback request — call them, agree a time, then enter it below
                      </div>
                    )}
                    <div className="text-ink"><strong>Phone:</strong> {r.phone_number}</div>
                    <div className="text-ink"><strong>Service:</strong> {r.service_type || 'Not specified'}</div>
                    {r.notes && <div className="text-mute mt-1">{r.notes}</div>}
                    <div className="text-mute mt-1">
                      Requested: {r.requested_start ? formatEventTime(r.requested_start) : 'No time on file (calendar wasn’t connected yet)'}
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-mute mb-1">Date</div>
                        <input
                          type="date"
                          className="w-full rounded-md border border-line px-2 py-1.5 text-[12.5px]"
                          value={manualTimes[r.id]?.date || ''}
                          onChange={e => setManualTimes(prev => ({ ...prev, [r.id]: { ...prev[r.id], date: e.target.value } }))}
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-mute mb-1">Time</div>
                        <input
                          type="time"
                          className="w-full rounded-md border border-line px-2 py-1.5 text-[12.5px]"
                          value={manualTimes[r.id]?.time || ''}
                          onChange={e => setManualTimes(prev => ({ ...prev, [r.id]: { ...prev[r.id], time: e.target.value } }))}
                        />
                      </div>
                    </div>
                    <div className="mt-2">
                      <div className="text-[11px] text-mute mb-1">Duration</div>
                      <select
                        className="w-full rounded-md border border-line px-2 py-1.5 text-[12.5px]"
                        value={manualTimes[r.id]?.duration || 60}
                        onChange={e => setManualTimes(prev => ({ ...prev, [r.id]: { ...prev[r.id], duration: Number(e.target.value) } }))}
                      >
                        <option value={30}>30 minutes</option>
                        <option value={60}>60 minutes</option>
                        <option value={90}>90 minutes</option>
                        <option value={120}>120 minutes</option>
                      </select>
                    </div>
                    <div className="mt-1.5 text-[11.5px] text-mute">
                      Choose the final time before confirming. Google Calendar availability will be checked again.
                    </div>

                    {conflicts[r.id] && (
                      <div className="mt-2.5 rounded-md bg-oxblood/10 border border-oxblood/25 px-2.5 py-2 text-[12px] text-oxblood">
                        ⚠️ This overlaps with existing appointments on your calendar (limit: {maxConcurrentSetting}).
                      </div>
                    )}
                    <div className="mt-2.5 flex gap-2">
                      <button
                        onClick={() => handleConfirmRequest(r.id, 'confirm', conflicts[r.id])}
                        disabled={!manualTimes[r.id]?.date || !manualTimes[r.id]?.time}
                        className={`flex-1 rounded-md py-1.5 text-[12.5px] font-semibold text-white transition disabled:opacity-50 disabled:pointer-events-none ${conflicts[r.id] ? 'bg-oxblood hover:bg-oxblood-dark' : 'bg-sage hover:bg-sage-dark'}`}
                      >
                        {conflicts[r.id] ? 'Book anyway' : 'Confirm'}
                      </button>
                      <button onClick={() => handleConfirmRequest(r.id, 'decline')} className="flex-1 rounded-md border border-line bg-white py-1.5 text-[12.5px] font-semibold text-ink hover:bg-porcelain transition">Decline</button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Upcoming confirmed bookings: the one place to cancel them */}
        {upcoming.length > 0 && (() => {
          const tz = form.timezone || 'America/New_York'
          const dayLabel = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' })
          const timeLabel = (iso) => new Date(iso).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
          const visible = showAllUpcoming ? upcoming : upcoming.slice(0, 6)
          const groups = []
          visible.forEach(b => {
            const day = dayLabel(b.requested_start)
            const last = groups[groups.length - 1]
            if (last && last.day === day) last.items.push(b)
            else groups.push({ day, items: [b] })
          })
          const via = { web: 'AI chat', form: 'Form', phone: 'Phone', callback: 'Callback' }
          return (
            <div className="rounded-xl border border-line bg-white p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="font-display text-[15px] font-semibold text-ink">
                  📅 Upcoming Bookings ({upcoming.length})
                </h2>
                <a href="https://calendar.google.com/calendar/" target="_blank" rel="noopener noreferrer" className="text-[12px] text-mute underline hover:text-ink">
                  Open Google Calendar
                </a>
              </div>
              {groups.map(g => (
                <div key={g.day} className="mb-3 last:mb-0">
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-mute">{g.day}</p>
                  <div className="divide-y divide-line rounded-lg border border-line">
                    {g.items.map(b => (
                      <div key={b.id} className={`px-3 py-2.5 text-[13px] ${b.calendar_state === 'missing' ? 'bg-brass/5' : ''}`}>
                        <div className="flex items-center justify-between gap-3">
                          <p className="min-w-0 truncate text-ink">
                            <span className="font-semibold">{timeLabel(b.requested_start)}</span>
                            <span className="text-mute"> · {b.customer_name || b.phone_number}{b.service_type ? ` · ${b.service_type}` : ''}{via[b.source] ? ` · ${via[b.source]}` : ''}</span>
                          </p>
                          <button
                            onClick={() => handleCancelBooking(b)}
                            disabled={cancellingId === b.id}
                            className="shrink-0 text-[12.5px] font-semibold text-oxblood underline-offset-2 hover:underline disabled:opacity-50"
                          >
                            {cancellingId === b.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        </div>
                        {b.calendar_state === 'missing' && (
                          <p className="mt-1 text-[12px] text-ink">
                            ⚠️ No longer on your Google Calendar, and the customer has not been told. Cancel it here to text them, or re-add the event if it was deleted by mistake.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {upcoming.length > 6 && (
                <button onClick={() => setShowAllUpcoming(v => !v)} className="mt-2 text-[12.5px] font-semibold text-ink underline underline-offset-2">
                  {showAllUpcoming ? 'Show fewer' : `Show all ${upcoming.length}`}
                </button>
              )}
              <p className="mt-3 text-[12px] text-mute">
                Cancel bookings here, not by deleting them in Google Calendar: this frees the time slot, removes the calendar event and texts the customer.
              </p>
            </div>
          )
        })()}
        {pendingRequests.length === 0 && upcoming.length === 0 && (
          <p className="py-8 text-center text-[13.5px] text-mute">No pending requests or upcoming bookings right now.</p>
        )}
            </div>
          )}

          {activeTab === 'details' && (
            <div className="space-y-7">
              <div>
                <h3 className={sectionTitle}>About your salon</h3>
                <p className={`${helper} mb-4`}>What the AI tells customers when they ask where you are or when you're open.</p>
                <div className="space-y-4">
                  <div>
                    <label className={label}>Business name</label>
                    <input className={input} value={form.business_name} onChange={e => setForm({ ...form, business_name: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Address</label>
                    <input className={input} value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Contact phone <span className="text-mute font-normal">(for handoff to a human)</span></label>
                    <input className={input} value={form.contact_phone} onChange={e => setForm({ ...form, contact_phone: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Business hours</label>
                    <input className={input} placeholder='e.g. "Mon-Fri 9-6, Sat 10-4"' value={form.business_hours_text} onChange={e => setForm({ ...form, business_hours_text: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Timezone <span className="text-mute font-normal">(affects AI scheduling accuracy)</span></label>
                    <select className={input} value={form.timezone} onChange={e => setForm({ ...form, timezone: e.target.value })}>
                      {TIMEZONES.map(tz => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              <div className="border-t border-line pt-6">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h3 className={sectionTitle}>Services &amp; pricing</h3>
                  <span className={helper}>Price ($) &amp; duration</span>
                </div>
                <p className={`${helper} mb-3`}>
                  Pick a quick service or add your own with its price and duration. Overall salon capacity is controlled under Booking rules below.
                </p>

                <div className="flex flex-wrap gap-2 mb-3">
                  {SERVICE_CHIPS.map(chip => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => addService(chip)}
                      className="rounded-full border border-line bg-white px-3 py-1 text-[12.5px] text-ink transition hover:border-oxblood"
                    >
                      + {chip}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => addService('')}
                    className="rounded-full border border-dashed border-oxblood/50 bg-oxblood/5 px-3 py-1 text-[12.5px] font-medium text-oxblood transition hover:border-oxblood hover:bg-oxblood/10"
                  >
                    + Custom
                  </button>
                </div>

                {settingsLoaded && !hasServices && (
                  <div
                    role="alert"
                    className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-900"
                  >
                    <span className="shrink-0 text-base leading-none">⚠️</span>
                    <div>
                      <p className="font-semibold">No services or prices added yet</p>
                      <p className="mt-0.5 text-amber-800">
                        When customers ask about pricing, the AI won&apos;t be able to quote automatically. Tap a quick tag above (e.g. <strong>+ Haircut</strong>, <strong>+ Color</strong>) to add your menu.
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  {services.map((s, i) => (
                    <div key={i} className="grid grid-cols-1 sm:grid-cols-[minmax(140px,1fr)_96px_112px_auto] gap-2 items-center">
                      <input
                        ref={el => {
                          if (el && focusServiceIdx === i) {
                            el.focus()
                            setFocusServiceIdx(null)
                          }
                        }}
                        className={input}
                        placeholder="Service name (e.g. Haircut)"
                        value={s.name}
                        onChange={e => updateService(i, { name: e.target.value })}
                      />
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-mute">$</span>
                        <input
                          className={`${input} pl-6`}
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          placeholder="0"
                          aria-label="Price"
                          value={s.price}
                          onChange={e => updateService(i, { price: e.target.value })}
                        />
                      </div>
                      {DURATION_OPTIONS.includes(Number(s.duration_min)) && !s._customDur ? (
                        <select
                          className={input}
                          aria-label="Duration in minutes"
                          value={Number(s.duration_min)}
                          onChange={e => {
                            if (e.target.value === 'custom') {
                              updateService(i, { _customDur: true, duration_min: s.duration_min || 180 })
                            } else {
                              updateService(i, { _customDur: false, duration_min: Number(e.target.value) })
                            }
                          }}
                        >
                          {DURATION_OPTIONS.map(mins => (
                            <option key={mins} value={mins}>{mins} min</option>
                          ))}
                          <option value="custom">Custom min...</option>
                        </select>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            className={`${input} px-2.5 text-center`}
                            type="number"
                            min="5"
                            max="600"
                            step="5"
                            aria-label="Custom duration in minutes"
                            value={s.duration_min}
                            onChange={e => updateService(i, { _customDur: true, duration_min: e.target.value })}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const fallback = DURATION_OPTIONS.includes(Number(s.duration_min)) ? Number(s.duration_min) : 60
                              updateService(i, { _customDur: false, duration_min: fallback })
                            }}
                            className="shrink-0 rounded-md border border-line bg-white px-1.5 py-2 text-[11px] text-mute hover:text-ink"
                            title="Back to preset durations"
                          >
                            List
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => removeService(i)}
                        className="px-2 py-2 text-mute hover:text-oxblood transition"
                        aria-label="Remove service"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => addService('')}
                  className="mt-3 text-[13px] font-medium text-oxblood hover:underline"
                >
                  + Add another service
                </button>
              </div>

              <div className="border-t border-line pt-6 space-y-4">
                <h3 className={sectionTitle}>Booking rules</h3>
                <div>
                  <label className={label}>Booking mode</label>
                  <select className={input} value={form.booking_mode} onChange={e => setForm({ ...form, booking_mode: e.target.value })}>
                    <option value="ai_collect_manual_confirm">AI collects request, owner confirms manually</option>
                    <option value="ai_auto_confirm">AI confirms bookings automatically</option>
                  </select>
                </div>
                <div>
                  <label className={label}>Customers served at the same time</label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    className={input}
                    value={form.max_concurrent_bookings}
                    onChange={e => setForm({ ...form, max_concurrent_bookings: e.target.value })}
                  />
                  <p className={`${helper} mt-1`}>
                    Total guests your salon can serve in overlapping time slots (default 1). For example, enter 2 or 3 if you have multiple stylists, or 2 if one stylist can overlap a cut while another client&apos;s color processes.
                  </p>
                </div>
                <div>
                  <label className={label}>Minimum advance booking (hours)</label>
                  <input type="number" className={input} value={form.min_advance_hours} onChange={e => setForm({ ...form, min_advance_hours: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Cancellation policy</label>
                  <textarea className={`${input} h-20`} placeholder="e.g. 50% fee for cancellations within 24 hours" value={form.cancellation_policy} onChange={e => setForm({ ...form, cancellation_policy: e.target.value })} />
                </div>
              </div>

              <div className="border-t border-line pt-6 space-y-4">
                <h3 className={sectionTitle}>Voice &amp; style</h3>
                <div>
                  <label className={label}>Reply tone</label>
                  <select className={input} value={form.tone} onChange={e => setForm({ ...form, tone: e.target.value })}>
                    <option value="professional">Professional &amp; concise</option>
                    <option value="friendly">Warm &amp; friendly</option>
                    <option value="humorous">Playful &amp; humorous</option>
                  </select>
                </div>
                <label className="flex items-center gap-2.5 text-[14px] text-ink cursor-pointer">
                  <input type="checkbox" checked={form.use_emoji} onChange={e => setForm({ ...form, use_emoji: e.target.checked })} className="h-4 w-4 rounded border-line accent-oxblood" />
                  Allow emojis in replies
                </label>
              </div>

              <div className="border-t border-line pt-6">
                {settingsLoaded && !hasServices && (
                  <div
                    role="alert"
                    className="mb-3 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900"
                  >
                    <span className="shrink-0">⚠️</span>
                    <span>
                      You haven&apos;t added any services yet — add them in <strong>Services &amp; pricing</strong> above so the AI can quote prices.
                    </span>
                  </div>
                )}
                <button onClick={handleSave} className={`${primaryBtn} w-full`}>Save Settings</button>
                {status && <p className={`${helper} mt-2.5 text-center`}>{status}</p>}
              </div>
            </div>
          )}

          {activeTab === 'connections' && (
            <div className="space-y-4">
              <div className={card}>
                <h3 className={`${sectionTitle} mb-1`}>🔗 Your booking page</h3>
                <p className={`${helper} mb-3.5`}>Share this with customers (Instagram bio, texts, your Google listing) so they can request an appointment themselves.</p>
                <div className="flex gap-2">
                  <input readOnly value={bookingUrl} onFocus={e => e.target.select()} className={`${input} text-[13px] text-mute`} />
                  <button
                    onClick={() => { navigator.clipboard.writeText(bookingUrl); setCopyStatus('Copied!'); setTimeout(() => setCopyStatus(''), 2000) }}
                    className={`${ghostBtn} shrink-0`}
                  >
                    {copyStatus || 'Copy'}
                  </button>
                </div>
              </div>

              <div className={card}>
                <div className="flex items-center justify-between mb-1">
                  <h3 className={sectionTitle}>📅 Google Calendar</h3>
                  {isCalendarConnected && (
                    <span className="flex items-center gap-1.5 rounded-full bg-sage/10 px-2.5 py-1 text-[11.5px] font-semibold text-sage-dark">
                      <span className="h-1.5 w-1.5 rounded-full bg-sage" /> Connected
                    </span>
                  )}
                </div>
                <p className={`${helper} mb-3.5`}>Lets the AI check your real availability and add confirmed bookings automatically.</p>
                {isCalendarConnected ? (
                  <div>
                    <button onClick={fetchCalendar} disabled={loadingCalendar} className={ghostBtn}>
                      {loadingCalendar ? 'Loading...' : 'Test sync — load next 7 days'}
                    </button>
                    {calendarError && <p className="mt-2.5 text-[12.5px] text-oxblood">⚠️ {calendarError}</p>}
                    {calendarEvents.length > 0 && (
                      <ul className="mt-3 space-y-1.5">
                        {calendarEvents.map(ev => (
                          <li key={ev.id} className="rounded-lg border border-line bg-porcelain px-3 py-2 text-[12.5px]">
                            <div className="font-medium text-ink">{ev.title}</div>
                            <div className="text-mute">{formatEventTime(ev.start)} — {formatEventTime(ev.end)}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <button onClick={handleConnectGoogle} className={primaryBtn}>Connect Google Calendar</button>
                )}
              </div>
            </div>
          )}

          {activeTab === 'tools' && (
            <div className="space-y-4">
              <div className={card}>
                <h3 className={`${sectionTitle} mb-1`}>💬 Try your AI assistant</h3>
                <p className={`${helper} mb-3.5`}>
                  Test how your AI assistant answers customers — it's the same assistant that chats on your booking page.
                </p>
                <Link href="/demo" className={primaryBtn}>Open Demo Chat →</Link>
              </div>

              <div className={card}>
                <h3 className={`${sectionTitle} mb-1`}>📞 Manually add appointment</h3>
                <p className={`${helper} mb-3.5`}>For customers who phone or walk in. Add their number to save them to your client list.</p>
                <div className="space-y-3">
                  <input className={input} placeholder="Client name" value={apptForm.clientName} onChange={e => setApptForm({ ...apptForm, clientName: e.target.value })} />
                  <input className={input} type="tel" placeholder="Phone number (optional)" value={apptForm.phone} onChange={e => setApptForm({ ...apptForm, phone: e.target.value })} />
                  <div className="flex gap-2">
                    <select className={input} value={apptForm.date} onChange={e => setApptForm({ ...apptForm, date: e.target.value })} aria-label="Date">
                      <option value="">Choose a date</option>
                      {APPT_DATE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                    <select className={input} value={apptForm.time} onChange={e => setApptForm({ ...apptForm, time: e.target.value })} aria-label="Time">
                      <option value="">Choose a time</option>
                      {APPT_TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input className={input} placeholder="Service" value={apptForm.service} onChange={e => setApptForm({ ...apptForm, service: e.target.value })} />
                    <input className={`${input} w-28 shrink-0`} type="number" placeholder="Min" value={apptForm.duration} onChange={e => setApptForm({ ...apptForm, duration: e.target.value })} />
                  </div>
                  <textarea className={`${input} h-16`} placeholder="Notes (optional)" value={apptForm.notes} onChange={e => setApptForm({ ...apptForm, notes: e.target.value })} />
                  <button onClick={() => handleAddAppointment()} className={`${primaryBtn} w-full`}>Add to Calendar</button>
                  {apptStatus && <p className={`${helper} text-center`}>{apptStatus}</p>}
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-porcelain text-mute">Loading...</div>}>
      <SettingsContent />
    </Suspense>
  )
}

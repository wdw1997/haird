'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase-client'
import Link from 'next/link'
import { formatCents, DEPOSIT_REASON_LABELS, OWNER_AGREEMENT_TEXT } from '@/lib/deposit'
import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import WalkInSettings from './WalkInSettings'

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
  { id: 'details', label: 'Business Details', dot: 'bg-oxblood' },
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

const SERVICE_CHIPS = ['Haircut', 'Fade', 'Beard trim', 'Kids cut', 'Line-up', 'Color', 'Highlights', 'Blowout', 'Cut & Style']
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
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') === 'tools' ? 'tools' : 'bookings')
  const [stylistId, setStylistId] = useState(null)
  const [form, setForm] = useState({
    business_name: '', address: '', contact_phone: '',
    business_hours_text: '', services_text: '',
    booking_mode: 'ai_collect_manual_confirm', min_advance_hours: 24,
    max_concurrent_bookings: 1,
    deposit_enabled: false, deposit_mode: 'prepay', deposit_percent: 30, deposit_refund_hours: 24, deposit_payment_link: '',
    deposit_trigger_no_show: true, deposit_no_show_threshold: 1, deposit_trigger_new_client: false,
    deposit_trigger_long_service: false, deposit_long_service_minutes: 90, deposit_trigger_weekend: false, deposit_owner_agreed_at: null,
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
  const [recent, setRecent] = useState([])
  const [ownerAgree, setOwnerAgree] = useState(false)
  const [noShowBusy, setNoShowBusy] = useState(null)
  const [depositRefs, setDepositRefs] = useState({})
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
          deposit_enabled: !!biz.deposit_enabled,
          deposit_mode: biz.deposit_mode === 'card_on_file' ? 'card_on_file' : 'prepay',
          deposit_percent: biz.deposit_percent || 30,
          deposit_refund_hours: biz.deposit_refund_hours || 24,
          deposit_payment_link: biz.deposit_payment_link || '',
          deposit_trigger_no_show: biz.deposit_trigger_no_show !== false,
          deposit_no_show_threshold: biz.deposit_no_show_threshold || 1,
          deposit_trigger_new_client: !!biz.deposit_trigger_new_client,
          deposit_trigger_long_service: !!biz.deposit_trigger_long_service,
          deposit_long_service_minutes: biz.deposit_long_service_minutes || 90,
          deposit_trigger_weekend: !!biz.deposit_trigger_weekend,
          deposit_owner_agreed_at: biz.deposit_owner_agreed_at || null,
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
        .from('appointment_requests').select('*').eq('stylist_id', stylist.id).in('status', ['pending', 'awaiting_deposit'])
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

  const handleNoShow = async (requestId, action, decision) => {
    if (action === 'mark' && !window.confirm('Mark this booking as a no-show? It is saved on your record for this client.')) return
    setNoShowBusy(requestId)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/appointments/mark-no-show', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, action, decision }),
      })
      const data = await res.json()
      if (!res.ok) { alert(data.error || 'Could not save this.'); return }
      await loadUpcoming()
    } finally {
      setNoShowBusy(null)
    }
  }

  const downloadEvidence = async (requestId) => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch(`/api/deposit/evidence?requestId=${encodeURIComponent(requestId)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (!res.ok) { const d = await res.json().catch(() => ({})); alert(d.error || 'Could not create the evidence record.'); return }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `evidence-${requestId}.txt`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Network error. Please try again.')
    }
  }

  const recordOwnerAgreement = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return null
      const res = await fetch('/api/deposit/owner-agreement', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agreed: true }),
      })
      const data = await res.json()
      return res.ok ? data.agreed_at : null
    } catch {
      return null
    }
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

    // No-show protection: same limits as the database checks, so mistakes show up here first.
    const clampInt = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt }
    const depPercent = clampInt(form.deposit_percent, 20, 50, 30)
    const depHours = clampInt(form.deposit_refund_hours, 1, 168, 24)
    const depThreshold = clampInt(form.deposit_no_show_threshold, 1, 10, 1)
    const depLongMinutes = clampInt(form.deposit_long_service_minutes, 30, 600, 90)
    const depLink = String(form.deposit_payment_link || '').trim()
    let depAgreedAt = form.deposit_owner_agreed_at || null
    if (form.deposit_enabled) {
      const p = Math.round(Number(form.deposit_percent))
      if (!Number.isFinite(p) || p < 20 || p > 50) { setStatus('Error: the deposit must be between 20% and 50% of the service price.'); return }
      if (!/^https:\/\/\S+$/i.test(depLink)) { setStatus('Error: add the https:// link to your own payment page.'); return }
      if (!form.deposit_trigger_no_show && !form.deposit_trigger_new_client && !form.deposit_trigger_long_service && !form.deposit_trigger_weekend) {
        setStatus('Error: choose at least one rule for who is asked.'); return
      }
      if (!depAgreedAt) {
        if (!ownerAgree) { setStatus('Error: please tick the box to accept the no-show protection terms.'); return }
        depAgreedAt = await recordOwnerAgreement()
        if (!depAgreedAt) { setStatus('Error: could not record your agreement. Please try again.'); return }
        setForm(f => ({ ...f, deposit_owner_agreed_at: depAgreedAt }))
      }
    }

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
      deposit_enabled: !!form.deposit_enabled,
      deposit_mode: form.deposit_mode === 'card_on_file' ? 'card_on_file' : 'prepay',
      deposit_percent: depPercent,
      deposit_refund_hours: depHours,
      deposit_payment_link: depLink || null,
      deposit_trigger_no_show: !!form.deposit_trigger_no_show,
      deposit_no_show_threshold: depThreshold,
      deposit_trigger_new_client: !!form.deposit_trigger_new_client,
      deposit_trigger_long_service: !!form.deposit_trigger_long_service,
      deposit_long_service_minutes: depLongMinutes,
      deposit_trigger_weekend: !!form.deposit_trigger_weekend,
      deposit_owner_agreed_at: depAgreedAt,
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
      if (res.ok) { setUpcoming(data.bookings || []); setRecent(data.recent || []) }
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

  const handleConfirmRequest = async (requestId, action, force = false, depositResolution = undefined) => {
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
        depositResolution,
        depositReference: depositResolution === 'received' ? (depositRefs[requestId] || '').trim() || undefined : undefined,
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
    // Always the salon's own time zone, so it matches the date/time boxes and what the client picked.
    return d.toLocaleString('en-US', { timeZone: form.timezone || 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  // One-line record of what the owner did about a deposit / saved card (shown in the booking lists).
  const depositTag = (b) => {
    if (!b?.deposit_mode || !b.deposit_confirmed_at) return ''
    const card = b.deposit_mode === 'card_on_file'
    const what = b.deposit_resolution === 'waived'
      ? (card ? 'Card requirement waived' : 'Deposit waived')
      : b.deposit_resolution === 'received'
        ? (card ? 'Card saved (you confirmed)' : 'Deposit received (you confirmed)')
        : (card ? 'Card confirmed' : 'Deposit confirmed')
    return `${what} · ${formatEventTime(b.deposit_confirmed_at)}${b.deposit_reference ? ` · ref ${b.deposit_reference}` : ''}`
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

  const jumpToTools = (event, targetId) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    setActiveTab('tools')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }))
  }

  return (
    <div className="min-h-screen bg-porcelain">
      <div className="mx-auto max-w-2xl px-5 py-10 md:py-14">

        {/* Header */}
        <div className="mb-8 flex items-start justify-between">
          <div>
            <div className="mb-3 flex items-center gap-4">
              <Link href="/" className="text-[13px] text-mute hover:text-ink transition">
                &larr; Back to Home
              </Link>
              <Link href="/after-sales" className="text-[13px] font-semibold text-oxblood hover:text-oxblood-dark transition">
                After-sales
              </Link>
            </div>
            <h1 className="font-display text-[28px] font-semibold text-ink tracking-tight">Business Settings</h1>
          </div>
          <span className={`mt-1 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${planType === 'free' ? 'bg-ink/5 text-mute' : 'bg-oxblood/10 text-oxblood'}`}>
            {planType}
          </span>
        </div>

        {/* Swatch tabs */}
        <div className="rounded-t-2xl bg-ink px-2 pt-2">
          {/* overflow-x-auto + shrink-0 + nowrap: on a narrow phone the row scrolls sideways instead of
              pushing the last tab (Tools) off the screen. pb-px/-mb-px keeps the active tab overlapping the card border. */}
          <div className="-mb-px flex items-end gap-1 overflow-x-auto pb-px [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TABS.map(tab => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={(e) => { setActiveTab(tab.id); e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }) }}
                  className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-xl px-3 py-3 text-[13px] transition sm:gap-2 sm:px-4 sm:text-[13.5px]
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
        {/* Shortcuts to the existing Tools tab entries */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-white px-4 py-3 text-[13px]">
          <span className="font-semibold text-ink">Quick links:</span>
          <a href="/settings?tab=tools#manual-appointment" onClick={e => jumpToTools(e, 'manual-appointment')} className="text-oxblood underline hover:text-oxblood-dark">Manually add appointment</a>
          <a href="/settings?tab=tools#walk-in-settings" onClick={e => jumpToTools(e, 'walk-in-settings')} className="text-oxblood underline hover:text-oxblood-dark">Walk-in line</a>
        </div>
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
                    {r.status === 'awaiting_deposit' && (
                      <div className="mb-2.5 rounded-md bg-brass/10 border border-brass/30 px-2.5 py-2 text-[12px] text-ink">
                        💵 {r.deposit_mode === 'card_on_file' ? 'Card on file' : 'Deposit'} needed{r.deposit_amount_cents ? ` (${formatCents(r.deposit_amount_cents)})` : ''}
                        {r.deposit_reason ? ` — ${String(r.deposit_reason).split(',').map(x => DEPOSIT_REASON_LABELS[x] || x).join(', ')}` : ''}.{' '}
                        {r.deposit_consented_at
                          ? `The client agreed to your rules ${formatEventTime(r.deposit_consented_at)} and was sent to your payment page. `
                          : 'The client has not agreed to your rules yet. '}
                        {(() => {
                          const code = (String(r.notes || '').match(/\[Code:([A-Z0-9]{4,10})\]/i) || [])[1]
                          return <>Open your own payment system and check the {r.deposit_mode === 'card_on_file' ? 'saved card' : 'deposit'}{r.phone_number ? <> (phone <strong>{r.phone_number}</strong></> : null}{code ? <>, booking code <strong>{code.toUpperCase()}</strong></> : null}{r.phone_number ? ')' : ''}. Then choose &quot;{r.deposit_mode === 'card_on_file' ? 'Card saved' : 'Deposit received'}&quot;, or waive it for this client. </>
                        })()}
                        {r.deposit_consented_at && (
                          <button onClick={() => downloadEvidence(r.id)} className="ml-2 underline hover:text-oxblood">Download evidence</button>
                        )}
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
                    {r.status === 'awaiting_deposit' ? (
                      <div className="mt-2.5 space-y-2">
                        <input
                          type="text" maxLength={60}
                          placeholder="Payment reference (optional, e.g. last digits of the transaction ID, never a card number)"
                          className="w-full rounded-md border border-line px-2.5 py-1.5 text-[12.5px]"
                          value={depositRefs[r.id] || ''}
                          onChange={e => setDepositRefs(prev => ({ ...prev, [r.id]: e.target.value }))}
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => handleConfirmRequest(r.id, 'confirm', conflicts[r.id], 'received')}
                            disabled={!manualTimes[r.id]?.date || !manualTimes[r.id]?.time}
                            className={`min-w-[160px] flex-1 rounded-md py-1.5 text-[12.5px] font-semibold text-white transition disabled:opacity-50 disabled:pointer-events-none ${conflicts[r.id] ? 'bg-oxblood hover:bg-oxblood-dark' : 'bg-sage hover:bg-sage-dark'}`}
                          >
                            {conflicts[r.id] ? 'Book anyway — ' : ''}{r.deposit_mode === 'card_on_file' ? 'Card saved — confirm' : 'Deposit received — confirm'}
                          </button>
                          <button
                            onClick={() => handleConfirmRequest(r.id, 'confirm', conflicts[r.id], 'waived')}
                            disabled={!manualTimes[r.id]?.date || !manualTimes[r.id]?.time}
                            className="min-w-[120px] flex-1 rounded-md border border-line bg-white py-1.5 text-[12.5px] font-semibold text-ink hover:bg-porcelain transition disabled:opacity-50 disabled:pointer-events-none"
                          >
                            Waive &amp; confirm
                          </button>
                          <button onClick={() => handleConfirmRequest(r.id, 'decline')} className="rounded-md border border-line bg-white px-4 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-porcelain transition">Decline</button>
                        </div>
                      </div>
                    ) : (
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
                    )}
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
                        {depositTag(b) && (
                          <p className="mt-1 text-[12px] text-mute">
                            💵 {depositTag(b)}
                            <button onClick={() => downloadEvidence(b.id)} className="ml-2 underline hover:text-ink">Download evidence</button>
                          </p>
                        )}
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
        {recent.length > 0 && (
          <div className="rounded-xl border border-line bg-white p-5">
            <h2 className="font-display text-[15px] font-semibold text-ink">🕑 Recent bookings (last 14 days)</h2>
            <p className="mt-1 mb-3 text-[12px] text-mute">
              Did someone not come? Mark it so it is on record. You decide what to do about it; nothing is ever charged automatically.
            </p>
            <div className="divide-y divide-line rounded-lg border border-line">
              {recent.map(b => {
                const tz = form.timezone || 'America/New_York'
                const when = new Date(b.requested_start).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
                const decisionLabels = { kept_deposit: 'Kept the deposit', refunded_deposit: 'Refunded the deposit', charged_card: 'Charged the card (in your own system)', waived: 'Waived' }
                const options = b.deposit_mode === 'card_on_file' ? ['charged_card', 'waived'] : ['kept_deposit', 'refunded_deposit', 'waived']
                return (
                  <div key={b.id} className="px-3 py-2.5 text-[13px]">
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 truncate text-ink">
                        <span className="font-semibold">{when}</span>
                        <span className="text-mute"> · {b.customer_name || b.phone_number}{b.service_type ? ` · ${b.service_type}` : ''}</span>
                        {b.status === 'no_show' && <span className="ml-2 rounded bg-oxblood/10 px-1.5 py-0.5 text-[11px] font-semibold text-oxblood">No-show</span>}
                      </p>
                      {b.status === 'confirmed' ? (
                        <button onClick={() => handleNoShow(b.id, 'mark')} disabled={noShowBusy === b.id} className="shrink-0 text-[12.5px] font-semibold text-oxblood hover:underline disabled:opacity-50">
                          Mark as no-show
                        </button>
                      ) : (
                        <button onClick={() => handleNoShow(b.id, 'undo')} disabled={noShowBusy === b.id} className="shrink-0 text-[12.5px] text-mute underline hover:text-ink disabled:opacity-50">
                          Undo
                        </button>
                      )}
                    </div>
                    {depositTag(b) && <p className="mt-1 text-[12px] text-mute">💵 {depositTag(b)}</p>}
                    {b.status === 'no_show' && b.deposit_mode && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-mute">
                        {b.decision ? (
                          <span>Your decision: <strong className="text-ink">{decisionLabels[b.decision] || b.decision}</strong></span>
                        ) : (
                          <>
                            <span>What did you decide?</span>
                            {options.map(d => (
                              <button key={d} onClick={() => handleNoShow(b.id, 'decision', d)} disabled={noShowBusy === b.id}
                                className="rounded-md border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:bg-porcelain disabled:opacity-50">
                                {decisionLabels[d]}
                              </button>
                            ))}
                          </>
                        )}
                        <button onClick={() => downloadEvidence(b.id)} className="underline hover:text-ink">Download evidence</button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
        {pendingRequests.length === 0 && upcoming.length === 0 && recent.length === 0 && (
          <p className="py-8 text-center text-[13.5px] text-mute">No pending requests or upcoming bookings right now.</p>
        )}
            </div>
          )}

          {activeTab === 'details' && (
            <div className="space-y-7">
              <div>
                <h3 className={sectionTitle}>About your business</h3>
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
                  Pick a quick service or add your own with its price and duration. Overall capacity is controlled under Booking rules below.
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
                    Total guests you can serve in overlapping time slots (default 1). For example, enter 2 or 3 if you have multiple stylists, or 2 if one stylist can overlap a cut while another client&apos;s color processes.
                  </p>
                </div>
                <div>
                  <label className={label}>Minimum advance booking (hours)</label>
                  <input type="number" className={input} value={form.min_advance_hours} onChange={e => setForm({ ...form, min_advance_hours: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Cancellation policy</label>
                  <textarea className={`${input} h-20`} placeholder="e.g. 50% fee for cancellations within 24 hours" value={form.cancellation_policy} onChange={e => setForm({ ...form, cancellation_policy: e.target.value })} />
                  {form.deposit_enabled ? (() => {
                    const card = form.deposit_mode === 'card_on_file'
                    const h = Number(form.deposit_refund_hours) || 24
                    const p = Number(form.deposit_percent) || 30
                    const policy = form.cancellation_policy || ''
                    const mismatch = card ? /deposit|forfeit/i.test(policy) : /card on file|charged to (the|your) card/i.test(policy)
                    const suggestion = card
                      ? `Cancel at least ${h} hours ahead and nothing is charged. Cancelling later, or not showing up, may be charged up to ${p}% of the service price to the card on file. If we cancel or reschedule, no fee applies.`
                      : `Cancel at least ${h} hours ahead and your deposit is refunded. Cancelling later, or not showing up, may forfeit the deposit (${p}% of the service price). If we cancel or reschedule, your deposit is refunded in full.`
                    return (
                      <div className="mt-2 space-y-1.5">
                        <p className="text-[12.5px] text-mute leading-relaxed">
                          The terms a client ticks are built from your no-show settings and take priority. This text is what the AI repeats when a client asks, so keep it consistent. It can be left empty: the AI then tells clients to confirm with the shop.
                        </p>
                        {mismatch && (
                          <p className="text-[12.5px] text-oxblood leading-relaxed">
                            {card ? 'This text mentions a deposit, but you chose card on file (nothing is paid in advance).' : 'This text mentions a card on file, but you chose a prepaid deposit.'}
                          </p>
                        )}
                        <button type="button" onClick={() => setForm({ ...form, cancellation_policy: suggestion })} className="text-[12.5px] font-semibold text-ink underline underline-offset-2 hover:text-oxblood">
                          Use wording that matches my no-show settings
                        </button>
                      </div>
                    )
                  })() : null}
                </div>
              </div>

              <div className="border-t border-line pt-6 space-y-4">
                <h3 className={sectionTitle}>No-show protection</h3>
                <p className={helper}>
                  Ask for a deposit or a card on file, only from the clients your rules pick. You set the rules and the amount.
                  The money and the cards stay with you: clients pay or save a card on your own payment page, and Veloceia never receives, holds or charges anything.
                </p>
                <label className="flex items-center gap-2 text-[14px] text-ink">
                  <input type="checkbox" checked={!!form.deposit_enabled} onChange={e => setForm({ ...form, deposit_enabled: e.target.checked })} />
                  Turn on no-show protection
                </label>

                {form.deposit_enabled && (
                  <div className="space-y-4 rounded-xl border border-line bg-white p-4">
                    <div>
                      <label className={label}>What do you ask for?</label>
                      <select className={input} value={form.deposit_mode} onChange={e => setForm({ ...form, deposit_mode: e.target.value })}>
                        <option value="prepay">A deposit, paid in advance</option>
                        <option value="card_on_file">A card on file (nothing charged today)</option>
                      </select>
                      <p className={`${helper} mt-1`}>
                        {form.deposit_mode === 'card_on_file'
                          ? 'You need a page from your own system where a client can save a card (for example in Square or another booking system). Shops that only have a Stripe account usually can only use the deposit option.'
                          : 'Clients pay the deposit through a payment link from your own account (Stripe, Square, PayPal...). It is deducted from their bill at the visit.'}
                      </p>
                    </div>

                    <div>
                      <label className={label}>{form.deposit_mode === 'card_on_file' ? 'Link to your page for saving a card' : 'Link to your payment page'}</label>
                      <input className={input} placeholder="https://" value={form.deposit_payment_link} onChange={e => setForm({ ...form, deposit_payment_link: e.target.value })} />
                      <p className={`${helper} mt-1`}>Must start with https:// and be your own page. Clients only see it after they agree to your rules.</p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={label}>Amount (% of the service price)</label>
                        <input type="number" min="20" max="50" className={input} value={form.deposit_percent} onChange={e => setForm({ ...form, deposit_percent: e.target.value })} />
                      </div>
                      <div>
                        <label className={label}>Free to cancel up to (hours before)</label>
                        <input type="number" min="1" max="168" className={input} value={form.deposit_refund_hours} onChange={e => setForm({ ...form, deposit_refund_hours: e.target.value })} />
                      </div>
                    </div>
                    <p className={helper}>
                      Between 20% and 50%, and never more than the service price. The safest amount is a fair estimate of what a missed appointment really costs you.
                      {(() => {
                        const pct = Math.round(Number(form.deposit_percent))
                        const sample = services.find(s => s.name.trim() && Number(s.price) > 0)
                        if (!sample || !Number.isFinite(pct) || pct < 20 || pct > 50) return ''
                        return ` Example: ${sample.name.trim()} ($${Number(sample.price)}) would ask for ${formatCents(Math.round(Number(sample.price) * pct))}.`
                      })()}
                    </p>

                    <div>
                      <label className={label}>Who is asked? (any of these)</label>
                      <div className="space-y-2 text-[13.5px] text-ink">
                        <label className="flex items-center gap-2 flex-wrap">
                          <input type="checkbox" checked={!!form.deposit_trigger_no_show} onChange={e => setForm({ ...form, deposit_trigger_no_show: e.target.checked })} />
                          Clients with
                          <input type="number" min="1" max="10" className={`${input} !w-16 !py-1`} value={form.deposit_no_show_threshold} onChange={e => setForm({ ...form, deposit_no_show_threshold: e.target.value })} />
                          or more no-shows with you
                        </label>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={!!form.deposit_trigger_new_client} onChange={e => setForm({ ...form, deposit_trigger_new_client: e.target.checked })} />
                          New clients (first booking with you)
                        </label>
                        <label className="flex items-center gap-2 flex-wrap">
                          <input type="checkbox" checked={!!form.deposit_trigger_long_service} onChange={e => setForm({ ...form, deposit_trigger_long_service: e.target.checked })} />
                          Services longer than
                          <input type="number" min="30" max="600" className={`${input} !w-20 !py-1`} value={form.deposit_long_service_minutes} onChange={e => setForm({ ...form, deposit_long_service_minutes: e.target.value })} />
                          minutes
                        </label>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={!!form.deposit_trigger_weekend} onChange={e => setForm({ ...form, deposit_trigger_weekend: e.target.checked })} />
                          Weekend appointments (Friday to Sunday)
                        </label>
                      </div>
                      <p className={`${helper} mt-1`}>These rules only use your own booking history and the booking itself, never a guess about the person.</p>
                    </div>

                    {form.deposit_owner_agreed_at ? (
                      <p className={helper}>You accepted the no-show protection terms on {formatEventTime(form.deposit_owner_agreed_at)}.</p>
                    ) : (
                      <label className="flex items-start gap-2 rounded-lg border border-brass/40 bg-brass/5 p-3 text-[12.5px] text-ink">
                        <input type="checkbox" className="mt-0.5" checked={ownerAgree} onChange={e => setOwnerAgree(e.target.checked)} />
                        <span>{OWNER_AGREEMENT_TEXT}</span>
                      </label>
                    )}
                    <p className={helper}>Nothing is ever charged automatically. When a client does not come, you mark it yourself and decide what to do.</p>
                  </div>
                )}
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
              <div id="walk-in-settings" className="scroll-mt-4">
                <WalkInSettings />
              </div>

              <div className={card}>
                <h3 className={`${sectionTitle} mb-1`}>💬 Try your AI assistant</h3>
                <p className={`${helper} mb-3.5`}>
                  Test how your AI assistant answers customers — it's the same assistant that chats on your booking page.
                </p>
                <Link href="/demo" className={primaryBtn}>Open Demo Chat →</Link>
              </div>

              <div id="manual-appointment" className={`${card} scroll-mt-4`}>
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

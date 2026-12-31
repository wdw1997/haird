'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import AfterSalesEntry from './AfterSalesEntry'

const inputStyle = { padding: 12, borderRadius: 8, border: '1px solid #ccc', width: '100%', fontSize: 15, boxSizing: 'border-box', background: '#fff' }
const labelStyle = { fontWeight: 600, marginTop: 16, marginBottom: 6, display: 'block', fontSize: 14 }
const primaryBtn = (disabled) => ({
  width: '100%', marginTop: 16, padding: 14, background: disabled ? '#999' : '#2563eb',
  color: 'white', border: 'none', borderRadius: 8, fontSize: 16, fontWeight: 600,
  cursor: disabled ? 'not-allowed' : 'pointer',
})

const pad = (n) => String(n).padStart(2, '0')

function isValidUsPhone(input) {
  let digits = String(input || '').replace(/[^\d]/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)
}

function buildDateOptions(days = 60) {
  const out = []
  const start = new Date()
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    out.push({
      value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    })
  }
  return out
}

function buildTimeOptions() {
  const out = []
  for (let mins = 8 * 60; mins <= 20 * 60; mins += 30) {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    out.push({ value: `${pad(h)}:${pad(m)}`, label: `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}` })
  }
  return out
}

const SMS_BRAND = 'Veloceia'

function ConsentCheckbox({ biz, checked, onChange }) {
  return (
    <div style={{ marginTop: 18 }}>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} required />
        <span style={{ fontSize: 14, color: '#222', fontWeight: 500 }}>
          I agree to receive notification text message from {SMS_BRAND}.
        </span>
      </label>
      <p style={{ fontSize: 12, color: '#777', margin: '8px 0 0 24px', lineHeight: 1.5 }}>
        Appointment confirmations and updates from {biz?.business_name || 'this business'}, sent via {SMS_BRAND} (operated by
        Xinwei (Tongxiang) E-Commerce Co., Ltd.). Message frequency varies. Message and data rates may apply.
        Reply STOP to opt out, HELP for help. View our{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Privacy Policy</a>{' '}
        and{' '}
        <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Terms of Service</a>.
      </p>
    </div>
  )
}

function ContactFields({ contact, setContact }) {
  return (
    <>
      <label style={{ ...labelStyle, marginTop: 0 }}>Your name</label>
      <input style={inputStyle} placeholder="Jane Smith" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
      <label style={labelStyle}>Phone number *</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ ...inputStyle, width: 64, flex: 'none', textAlign: 'center', background: '#f5f5f5', color: '#444', fontWeight: 600 }} aria-label="Country code">+1</div>
        <input style={{ ...inputStyle, flex: 1, width: 'auto' }} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(555) 123-4567" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} required />
      </div>
    </>
  )
}

function DepositCard({ stylistId, phone, deposit, initialLink = null }) {
  const [agreed, setAgreed] = useState(false)
  const [link, setLink] = useState(initialLink)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const alreadyAgreed = !!deposit.consented_at || !!link

  const openPayment = (url) => { window.open(url, '_blank', 'noopener,noreferrer') }

  const proceed = async () => {
    setErr('')
    if (link) { openPayment(link); return }
    if (!agreed) return
    setLoading(true)
    try {
      const res = await fetch(`/api/book/${stylistId}/deposit-consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: deposit.request_id, phone, bookingCode: deposit.booking_code,
          agreed: true, checkbox: deposit.checkbox,
        }),
      })
      const data = await res.json()
      if (!res.ok) setErr(data.error || 'Something went wrong. Please try again.')
      else { setLink(data.link); openPayment(data.link) }
    } catch {
      setErr('Network error. Please try again.')
    }
    setLoading(false)
  }

  const afterText = deposit.mode === 'card_on_file'
    ? 'Once your card is saved, the shop will confirm your booking.'
    : 'Once the deposit is paid, the shop will confirm your booking.'

  return (
    <div style={{ marginTop: 10, padding: 14, borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', textAlign: 'left', fontSize: 13, color: '#78350f', lineHeight: 1.45 }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>{deposit.title}</div>
      <div>{deposit.summary}</div>
      {!alreadyAgreed && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, cursor: 'pointer', color: '#451a03' }}>
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
          <span>{deposit.checkbox}</span>
        </label>
      )}
      {alreadyAgreed && (
        <div style={{ marginTop: 8, fontSize: 12, color: '#92400e' }}>
          You agreed to these terms{deposit.consented_at ? ` on ${new Date(deposit.consented_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}.
        </div>
      )}
      <button
        type="button"
        onClick={proceed}
        disabled={loading || (!alreadyAgreed && !agreed)}
        style={{ marginTop: 10, width: '100%', padding: '10px 12px', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, color: 'white', background: loading || (!alreadyAgreed && !agreed) ? '#d1d5db' : '#111', cursor: loading || (!alreadyAgreed && !agreed) ? 'not-allowed' : 'pointer' }}
      >
        {loading ? 'One moment...' : link ? "Open the shop's payment page" : deposit.button}
      </button>
      {deposit.mode !== 'card_on_file' && deposit.booking_code && (
        <div style={{ marginTop: 8, fontSize: 12, color: '#92400e' }}>
          If the payment page asks for a booking code, enter <strong style={{ letterSpacing: 1 }}>{deposit.booking_code}</strong>. It helps the shop match your payment.
        </div>
      )}
      {link && <div style={{ marginTop: 8, fontSize: 12 }}>{afterText} The payment page opens in a new tab. If nothing opened, use the button above.</div>}
      {err && <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 13 }}>{err}</div>}
    </div>
  )
}

function LineCard({ stylistId, allowRemote }) {
  return (
    <div style={{ width: '100%', marginTop: 8, padding: 12, borderRadius: 10, border: '1px solid #ddd', background: '#fff', fontSize: 13, color: '#333' }}>
      {allowRemote
        ? <>Want a spot? <a href={`/line/${stylistId}`} style={{ color: '#2563eb', fontWeight: 600 }}>Join the walk-in line</a>. You add yourself; the assistant can&apos;t do it for you.</>
        : <>To join the walk-in line, scan the QR code at the shop.</>}
    </div>
  )
}

function LineBanner({ stylistId }) {
  const [line, setLine] = useState(null)
  useEffect(() => {
    fetch(`/api/queue/${stylistId}`).then(r => (r.ok ? r.json() : null)).then(setLine).catch(() => {})
  }, [stylistId])
  if (line?.state !== 'open') return null
  return (
    <p style={{ fontSize: 14, margin: '12px 0 0' }}>
      Walk-ins: {line.ahead} waiting, about {line.estimate.low}–{line.estimate.high} min (estimate).{' '}
      <a href={`/line/${stylistId}`} style={{ color: '#2563eb', fontWeight: 600 }}>{line.allow_remote ? 'Join the line' : 'See the line'}</a>
    </p>
  )
}

function ChatBox({ stylistId, biz, contact, setContact }) {
  const [sessionId] = useState(() => crypto.randomUUID())
  const [started, setStarted] = useState(false)
  const [gateError, setGateError] = useState('')
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [requested, setRequested] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const bottomRef = useRef(null)

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, sending])

  const startChat = (e) => {
    e.preventDefault()
    if (!isValidUsPhone(contact.phone)) { setGateError('Please enter a valid US phone number.'); return }
    if (!contact.agreed) { setGateError('Please check the box to agree to receive text messages.'); return }
    setGateError('')
    setStarted(true)
    setMessages([{ role: 'assistant', text: `Hi${contact.name ? ` ${contact.name.split(' ')[0]}` : ''}! I can help you book at ${biz?.business_name || 'the shop'}. What service are you looking for, and when would you like to come?` }])
  }

  const send = async () => {
    const text = input.trim()
    if (!text || sending || unavailable) return
    setInput('')
    setMessages(prev => [...prev, { role: 'customer', text }])
    setSending(true)
    try {
      const res = await fetch(`/api/book/${stylistId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, message: text, name: contact.name, phone: contact.phone, agreed: contact.agreed }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (res.status === 403) setUnavailable(true)
        setMessages(prev => [...prev, { role: 'system', text: data.message || data.error || 'Something went wrong. Please try again.' }])
      } else {
        setMessages(prev => [...prev, { role: 'assistant', text: data.reply, deposit: data.deposit || null, queue: data.queue || null }])
        if (data.requested) setRequested(data.deposit ? 'deposit' : data.confirmed ? 'confirmed' : true)
      }
    } catch {
      setMessages(prev => [...prev, { role: 'system', text: 'Something went wrong. Please try again.' }])
    }
    setSending(false)
  }

  if (!started) {
    return (
      <form onSubmit={startChat}>
        <p style={{ fontSize: 13, color: '#666', margin: '0 0 14px' }}>
          Chat to find a time — {biz?.business_name || 'the shop'} confirms it{biz?.can_text ? ' and texts you' : ' and contacts you'}.
        </p>
        <ContactFields contact={contact} setContact={setContact} />
        <ConsentCheckbox biz={biz} checked={contact.agreed} onChange={(v) => setContact({ ...contact, agreed: v })} />
        {gateError && <p style={{ color: '#d93025', fontSize: 13, marginTop: 12 }}>{gateError}</p>}
        <button type="submit" style={primaryBtn(false)}>Start chat</button>
      </form>
    )
  }

  return (
    <>
      <div style={{ height: 320, overflowY: 'auto', border: '1px solid #eee', borderRadius: 10, padding: 12, background: '#fafafa' }}>
        {messages.map((m, i) => (
          <div key={i} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: m.role === 'customer' ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
            <div style={{
              maxWidth: '80%', padding: '8px 12px', borderRadius: 14, fontSize: 14, lineHeight: 1.4,
              background: m.role === 'customer' ? '#2563eb' : m.role === 'system' ? '#fef3c7' : 'white',
              color: m.role === 'customer' ? 'white' : m.role === 'system' ? '#92400e' : '#111',
              border: m.role === 'assistant' ? '1px solid #e5e5e5' : 'none',
            }}>{m.text}</div>
            {m.queue && <LineCard stylistId={stylistId} allowRemote={m.queue.allowRemote} />}
            {m.deposit && (
              <div style={{ width: '100%' }}>
                <DepositCard stylistId={stylistId} phone={contact.phone} deposit={m.deposit} />
              </div>
            )}
          </div>
        ))}
        {sending && <div style={{ color: '#999', fontSize: 13 }}>Typing...</div>}
        <div ref={bottomRef} />
      </div>
      {requested && (
        <p style={{ fontSize: 13, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 12px', margin: '10px 0 0' }}>
          {requested === 'deposit'
            ? `✅ Request received. Please finish the step in the box above so ${biz?.business_name || 'the shop'} can confirm it.`
            : requested === 'confirmed'
            ? `✅ Booked with ${biz?.business_name || 'the shop'}.${biz?.can_text ? ' A confirmation text is on its way.' : ''}`
            : <>✅ Request sent. {biz?.business_name || 'The shop'} {biz?.can_text ? "will text you once it's confirmed." : 'will contact you to confirm.'}</>}
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <input
          value={input}
          maxLength={500}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder="Type a message..."
          style={{ ...inputStyle, flex: 1, width: 'auto' }}
          disabled={sending || unavailable}
        />
        <button onClick={send} disabled={sending || unavailable || !input.trim()}
          style={{ padding: '0 18px', background: sending || !input.trim() ? '#ccc' : '#2563eb', color: 'white', border: 'none', borderRadius: 8, fontWeight: 600 }}>
          Send
        </button>
      </div>
      <p style={{ fontSize: 11, color: '#999', margin: '6px 2px 0' }}>Never type card numbers or other payment details here.</p>
    </>
  )
}

function BookingCodeCard({ code, onCopy }) {
  const [copied, setCopied] = useState(false)
  if (!code) return null

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(code)
      setCopied(true)
      onCopy?.()
      setTimeout(() => setCopied(false), 2000)
    } catch {}
  }

  return (
    <div style={{ marginTop: 16, padding: 14, borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', textAlign: 'left' }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#166534' }}>
        ✅ Booking request sent! Your booking code:
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
        <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: 2, fontFamily: 'monospace', color: '#111' }}>
          {code}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #86efac', background: '#fff', fontSize: 12, fontWeight: 600, color: '#166534', cursor: 'pointer' }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p style={{ fontSize: 12, color: '#15803d', margin: '8px 0 0', lineHeight: 1.5 }}>
        No SMS is sent — please screenshot or save this code. You&apos;ll need it to cancel online.
      </p>
    </div>
  )
}

function ManageBookingModal({ stylistId, biz }) {
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [bookingCode, setBookingCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [bookings, setBookings] = useState(null)
  const [salonInfo, setSalonInfo] = useState(null)
  const [cancellingId, setCancellingId] = useState(null)
  const [cancelReason, setCancelReason] = useState('')
  const [feedback, setFeedback] = useState('')
  const [errMsg, setErrMsg] = useState('')

  useEffect(() => {
    if (!open) return
    try {
      const raw = window.localStorage.getItem(`haird_booking_${stylistId}`)
      if (raw) {
        const saved = JSON.parse(raw)
        if (saved?.phone) setPhone((prev) => prev || saved.phone)
        if (saved?.code) setBookingCode((prev) => prev || saved.code)
      }
    } catch {}
  }, [open, stylistId])

  const handleLookup = async (e) => {
    e.preventDefault()
    setErrMsg('')
    setFeedback('')
    if (!isValidUsPhone(phone)) {
      setErrMsg('Please enter a valid US phone number.')
      return
    }
    if (!bookingCode.trim()) {
      setErrMsg('Please enter your booking code.')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/appointments/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stylistId, phone, bookingCode: bookingCode.trim().toUpperCase() }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrMsg(data.error || 'Could not look up your booking.')
      } else {
        setBookings(data.appointments || [])
        setSalonInfo(data.salon || null)
      }
    } catch {
      setErrMsg('Network error. Please try again.')
    }
    setLoading(false)
  }

  const handleCancel = async (requestId) => {
    if (!window.confirm('Are you sure you want to cancel this appointment?')) return
    setCancellingId(requestId)
    setErrMsg('')
    setFeedback('')
    try {
      const res = await fetch('/api/appointments/cancel-by-customer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          phone,
          bookingCode: bookingCode.trim().toUpperCase(),
          reason: cancelReason,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrMsg(data.error || 'Failed to cancel appointment.')
      } else {
        setBookings((prev) => (prev || []).filter((item) => item.id !== requestId))
        setFeedback('Your appointment has been cancelled. You can book a new time anytime.')
      }
    } catch {
      setErrMsg('Network error. Please try again.')
    }
    setCancellingId(null)
  }

  const tz = salonInfo?.timezone || 'America/New_York'
  const salonPhone = salonInfo?.phone || biz?.contact_phone || ''
  const salonDial = salonPhone.replace(/[^\d+]/g, '')

  return (
    <>
      <div style={{ marginTop: 28, paddingTop: 18, borderTop: '1px solid #eee', textAlign: 'center' }}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{ background: 'none', border: 'none', color: '#555', fontSize: 13, textDecoration: 'underline', cursor: 'pointer' }}
        >
          Manage or cancel an existing booking
        </button>
      </div>

      {open && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 420, padding: 24, boxShadow: '0 10px 30px rgba(0,0,0,0.2)', textAlign: 'left' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontSize: 18, margin: 0 }}>Manage Your Booking</h2>
              <button
                type="button"
                onClick={() => { setOpen(false); setBookings(null); setErrMsg(''); setFeedback('') }}
                style={{ background: 'none', border: 'none', fontSize: 18, color: '#666', cursor: 'pointer' }}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: 13, color: '#666', marginTop: 0, marginBottom: 12 }}>
              Enter your phone number and booking code to view or cancel your booking.
            </p>

            <form onSubmit={handleLookup} style={{ display: 'flex', gap: 8 }}>
              <div style={{ ...inputStyle, width: 54, flex: 'none', textAlign: 'center', background: '#f5f5f5', color: '#444', fontWeight: 600 }}>+1</div>
              <input
                type="tel"
                inputMode="tel"
                placeholder="(555) 123-4567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                style={{ ...inputStyle, flex: 1, width: 'auto' }}
                required
              />
              <button
                type="submit"
                disabled={loading}
                style={{ padding: '0 16px', background: loading ? '#999' : '#111', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 14, cursor: loading ? 'not-allowed' : 'pointer' }}
              >
                {loading ? '...' : 'Find'}
              </button>
            </form>

            <div style={{ marginTop: 10 }}>
              <input
                type="text"
                maxLength={10}
                placeholder="Booking code (e.g. 8F3K2P)"
                value={bookingCode}
                onChange={(e) => setBookingCode(e.target.value.toUpperCase())}
                style={{ ...inputStyle, fontSize: 14, letterSpacing: 1 }}
              />
            </div>

            <p style={{ fontSize: 12, color: '#666', marginTop: 8, marginBottom: 0, lineHeight: 1.5 }}>
              Forgot your booking code? Please contact{' '}
              <strong>{salonInfo?.name || biz?.business_name || 'the shop'}</strong>
              {salonPhone ? (
                <>
                  {' '}at <a href={`tel:${salonDial}`} style={{ color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>{salonPhone}</a>
                </>
              ) : null}{' '}
              for help.
            </p>

            {errMsg && <p style={{ color: '#d93025', fontSize: 13, marginTop: 10, marginBottom: 0 }}>{errMsg}</p>}
            {feedback && <p style={{ color: '#166534', background: '#f0fdf4', padding: '8px 10px', borderRadius: 8, fontSize: 13, marginTop: 10, marginBottom: 0 }}>{feedback}</p>}

            {bookings && bookings.length === 0 && (
              <p style={{ fontSize: 13, color: '#666', textAlign: 'center', padding: '18px 0 6px' }}>
                No upcoming pending or confirmed bookings found for this number and booking code.
              </p>
            )}

            {bookings && bookings.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <label style={{ ...labelStyle, marginTop: 0 }}>Reason for cancelling (optional)</label>
                <select style={inputStyle} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}>
                  <option value="">Prefer not to say</option>
                  <option value="Emergency or illness">Emergency or illness</option>
                  <option value="My schedule changed">My schedule changed</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            )}

            {bookings && bookings.length > 0 && (
              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {bookings.map((b) => (
                  <div key={b.id} style={{ border: '1px solid #e5e5e5', borderRadius: 10, padding: 12, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: '#111' }}>{b.service_type || 'Appointment'}</div>
                      <div style={{ fontSize: 13, color: '#555', marginTop: 2 }}>
                        {b.requested_start
                          ? new Date(b.requested_start).toLocaleString('en-US', {
                              timeZone: tz,
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })
                          : 'Time pending'}
                      </div>
                      <span style={{ display: 'inline-block', marginTop: 4, fontSize: 11, fontWeight: 600, textTransform: 'uppercase', padding: '2px 6px', borderRadius: 4, background: b.status === 'confirmed' ? '#dcfce7' : '#fef3c7', color: b.status === 'confirmed' ? '#166534' : '#92400e' }}>
                        {b.status === 'awaiting_deposit' ? 'Action needed' : b.status}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={cancellingId === b.id}
                      onClick={() => handleCancel(b.id)}
                      style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: 13, fontWeight: 600, cursor: cancellingId === b.id ? 'not-allowed' : 'pointer' }}
                    >
                      {cancellingId === b.id ? 'Cancelling...' : 'Cancel'}
                    </button>
                    {b.deposit && (
                      <div style={{ flexBasis: '100%' }}>
                        <DepositCard stylistId={stylistId} phone={phone} deposit={b.deposit} initialLink={b.deposit.link || null} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}

export default function PublicBookingPage() {
  const { stylistId } = useParams()

  const [biz, setBiz] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [mode, setMode] = useState('chat') // 'chat' | 'form'

  const [contact, setContact] = useState({ name: '', phone: '', agreed: false })
  const [form, setForm] = useState({ service: '', message: '', date: '', time: '', duration: 60 })
  const [selectedServices, setSelectedServices] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [submittedCode, setSubmittedCode] = useState('')
  const [submittedConfirmed, setSubmittedConfirmed] = useState(false)
  const [submittedDeposit, setSubmittedDeposit] = useState(null)
  const [error, setError] = useState('')

  const dateOptions = useMemo(() => buildDateOptions(), [])
  const timeOptions = useMemo(() => buildTimeOptions(), [])

  useEffect(() => {
    if (!stylistId) return
    fetch(`/api/book/${stylistId}`)
      .then(async (res) => {
        // 404 = this salon link does not exist; anything else is a temporary problem
        if (!res.ok) { if (res.status === 404) setNotFound(true); else setLoadFailed(true); return }
        setBiz(await res.json())
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false))
  }, [stylistId])

  const toggleService = (svc) => {
    setSelectedServices(prev => {
      const exists = prev.some(item => item.name === svc.name)
      const next = exists ? prev.filter(item => item.name !== svc.name) : [...prev, svc]

      if (next.length > 0) {
        const totalMins = Math.min(
          600,
          Math.max(15, next.reduce((sum, item) => sum + (Number(item.duration_min) || 60), 0))
        )
        const names = next.map(item => item.name).join(' + ')
        setForm(f => ({ ...f, service: names, duration: totalMins }))
      } else {
        setForm(f => ({ ...f, service: '', duration: 60 }))
      }
      return next
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!isValidUsPhone(contact.phone)) {
      setError('Please enter a valid US phone number.')
      return
    }
    if (!form.date || !form.time) {
      setError('Please choose a preferred date and time.')
      return
    }
    if (!contact.agreed) {
      setError('Please check the box to agree to receive text messages.')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/book/${stylistId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, name: contact.name, phone: contact.phone, agreed: contact.agreed }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Something went wrong. Please try again.')
        setSubmitting(false)
        return
      }
      if (data.bookingCode) {
        setSubmittedCode(data.bookingCode)
        try {
          window.localStorage.setItem(
            `haird_booking_${stylistId}`,
            JSON.stringify({ phone: contact.phone, code: data.bookingCode })
          )
        } catch {}
      }
      setSubmittedConfirmed(!!data.confirmed)
      setSubmittedDeposit(data.deposit || null)
      setSubmitted(true)
    } catch {
      setError('Something went wrong. Please try again.')
    }
    setSubmitting(false)
  }

  if (loading) {
    return (
      <div role="status" aria-label="Loading booking page" style={{ maxWidth: 480, margin: '0 auto', padding: '40px 24px' }}>
        <div className="animate-pulse">
          <div style={{ width: 86, height: 18, borderRadius: 6, background: '#e5e5e5', marginBottom: 16 }} />
          <div style={{ width: '62%', height: 30, borderRadius: 8, background: '#e5e5e5', marginBottom: 10 }} />
          <div style={{ width: '45%', height: 14, borderRadius: 6, background: '#eeeeee', marginBottom: 24 }} />
          <div style={{ height: 42, borderRadius: 10, background: '#f1f1f1', marginBottom: 14 }} />
          <div style={{ height: 132, borderRadius: 16, background: '#f1f1f1', marginBottom: 12 }} />
          <div style={{ height: 44, borderRadius: 10, background: '#f1f1f1' }} />
        </div>
      </div>
    )
  }

  if (loadFailed) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: '#666' }}>
        <p>We couldn&apos;t load this booking page right now.</p>
        <button onClick={() => window.location.reload()} style={{ marginTop: 12, padding: '8px 16px', borderRadius: 8, border: '1px solid #ccc', background: '#fff', cursor: 'pointer' }}>
          Try again
        </button>
      </div>
    )
  }

  if (notFound) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: '#666' }}>
        This booking page isn't available.
      </div>
    )
  }

  if (submitted) {
    return (
      <div style={{ maxWidth: 480, margin: '80px auto', padding: 32, textAlign: 'center' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>✅</div>
        <h1 style={{ fontSize: 22, marginBottom: 8 }}>{submittedDeposit ? 'Almost done!' : submittedConfirmed ? "You're booked!" : 'Request received!'}</h1>
        <p style={{ color: '#666', fontSize: 15 }}>
          {submittedDeposit ? (
            <>Thanks{contact.name ? `, ${contact.name}` : ''}! Your request is saved. To hold your time, please read and agree to the terms below. {biz?.business_name || 'The shop'} confirms it once the step is done.</>
          ) : submittedConfirmed ? (
            <>Thanks{contact.name ? `, ${contact.name}` : ''}! Your appointment with {biz?.business_name || 'the shop'} is confirmed{form.date && form.time ? ` for ${form.date} at ${form.time}` : ''}.{biz?.can_text ? ' A confirmation text is on its way.' : ''}</>
          ) : (
            <>Thanks{contact.name ? `, ${contact.name}` : ''}! {biz?.business_name || 'We'} {biz?.can_text ? 'will text you' : 'will contact you'} shortly to confirm
            {form.date && form.time ? ' your requested time' : ''}.</>
          )}
        </p>
        <BookingCodeCard code={submittedCode} />
        {submittedDeposit && <DepositCard stylistId={stylistId} phone={contact.phone} deposit={submittedDeposit} />}
        <ManageBookingModal stylistId={stylistId} biz={biz} />
      </div>
    )
  }

  const chatEnabled = !!biz?.chat_enabled
  const address = (biz?.address || '').replace(/[,\s]+$/, '')
  const dial = (biz?.contact_phone || '').replace(/[^\d+]/g, '')
  const showForm = !chatEnabled || mode === 'form'
  const showChat = chatEnabled && mode === 'chat'

  const tabStyle = (active) => ({
    flex: 1, padding: '10px 8px', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer',
    background: active ? '#fff' : 'transparent', color: active ? '#111' : '#666',
    boxShadow: active ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
  })

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: '40px 24px' }}>
      <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.03em', color: '#111', marginBottom: 14 }}>Veloceia.</div>
      <h1 style={{ fontSize: 26, marginBottom: 4 }}>{biz?.business_name || 'Book an appointment'}</h1>
      {(address || biz?.contact_phone) && (
        <p style={{ color: '#666', fontSize: 14, marginTop: 0, marginBottom: 0 }}>
          {address && <span>📍 {address}</span>}
          {address && biz?.contact_phone && <span> · </span>}
          {biz?.contact_phone && (
            <a href={`tel:${dial}`} style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>📞 {biz.contact_phone}</a>
          )}
        </p>
      )}
      {biz?.business_hours && (
        <p style={{ color: '#666', fontSize: 13, marginTop: 6, marginBottom: 0 }}>
          🕒 {biz.business_hours}
        </p>
      )}

      <LineBanner stylistId={stylistId} />

      {biz?.services?.length > 0 && (
        <div style={{ margin: '16px 0', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {biz.services.map((s, i) => (
            <span key={i} style={{ background: '#f1f1f1', borderRadius: 20, padding: '4px 12px', fontSize: 13, color: '#444' }}>
              {typeof s === 'string' ? s : s.name}
            </span>
          ))}
        </div>
      )}

      {chatEnabled && (
        <div style={{ display: 'flex', gap: 4, background: '#f1f1f1', borderRadius: 10, padding: 4, marginTop: 8 }}>
          <button type="button" style={tabStyle(mode === 'chat')} onClick={() => setMode('chat')}>💬 Chat with AI</button>
          <button type="button" style={tabStyle(mode === 'form')} onClick={() => setMode('form')}>📝 Quick form</button>
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        {chatEnabled && (
          <div style={{ display: showChat ? 'block' : 'none' }}>
            <ChatBox stylistId={stylistId} biz={biz} contact={contact} setContact={setContact} />
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSubmit}>
            <p style={{ fontSize: 13, color: '#666', margin: '0 0 14px' }}>
              Request a time — {biz?.business_name || 'the shop'} confirms it{biz?.can_text ? ' and texts you' : ' and contacts you'}.
            </p>
            <ContactFields contact={contact} setContact={setContact} />

            <label style={labelStyle}>What are you looking for? (select one or more)</label>
            {biz?.services?.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                {biz.services.map((s, i) => {
                  const svcObj = typeof s === 'string'
                    ? { name: s, price: null, duration_min: 60 }
                    : { name: s.name || '', price: s.price ?? null, duration_min: Number(s.duration_min) || 60 }
                  const active = selectedServices.some(item => item.name === svcObj.name)
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleService(svcObj)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 20,
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: 'pointer',
                        border: active ? '1px solid #2563eb' : '1px solid #d1d5db',
                        background: active ? '#eff6ff' : '#fff',
                        color: active ? '#1d4ed8' : '#374151',
                      }}
                    >
                      {active ? '✓ ' : '+ '}
                      {svcObj.name}
                      {svcObj.price != null && svcObj.price !== '' ? ` ($${svcObj.price})` : ''}
                      {svcObj.duration_min ? ` · ${svcObj.duration_min}m` : ''}
                    </button>
                  )
                })}
              </div>
            )}
            <input
              style={inputStyle}
              placeholder="e.g. Haircut + Color"
              value={form.service}
              onChange={(e) => setForm({ ...form, service: e.target.value })}
            />

            <label style={labelStyle}>When would you like to come?</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <select style={{ ...inputStyle, flex: 1.2 }} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required aria-label="Preferred date">
                <option value="">Choose a date</option>
                {dateOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <select style={{ ...inputStyle, flex: 1 }} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} required aria-label="Preferred time">
                <option value="">Choose a time</option>
                {timeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {biz?.business_hours && (
              <p style={{ fontSize: 12, color: '#666', margin: '6px 0 0' }}>
                Opening hours: {biz.business_hours}. Requests outside these hours are subject to owner confirmation.
              </p>
            )}

            <label style={labelStyle}>Estimated appointment length</label>
            <select
              style={inputStyle}
              value={form.duration}
              onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })}
            >
              {[30, 45, 60, 90, 120, 150, 180, 240, 300].map(mins => (
                <option key={mins} value={mins}>
                  {mins >= 60
                    ? `${Math.floor(mins / 60)} hr${mins >= 120 ? 's' : ''}${mins % 60 ? ` ${mins % 60} min` : ''}`
                    : `${mins} minutes`}
                </option>
              ))}
            </select>

            <label style={labelStyle}>Anything else we should know? (optional)</label>
            <textarea
              style={{ ...inputStyle, height: 70, resize: 'vertical' }}
              placeholder="Preferred day/time, any details..."
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
            />

            <ConsentCheckbox biz={biz} checked={contact.agreed} onChange={(v) => setContact({ ...contact, agreed: v })} />

            {error && <p style={{ color: '#d93025', fontSize: 13, marginTop: 12 }}>{error}</p>}

            <button type="submit" disabled={submitting} style={{ ...primaryBtn(submitting), marginTop: 20 }}>
              {submitting ? 'Sending...' : 'Book Now'}
            </button>
          </form>
        )}
      </div>

      <ManageBookingModal stylistId={stylistId} biz={biz} />
      <AfterSalesEntry stylistId={stylistId} biz={biz} />
    </div>
  )
}

'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'

// Customer after-sales submission, bound to one salon via [stylistId].
// The original booking form / deposit / queue / chat are untouched — this is
// a separate page the booking page links to.

const inputStyle = { padding: 12, borderRadius: 8, border: '1px solid #ccc', width: '100%', fontSize: 15, boxSizing: 'border-box', background: '#fff' }
const labelStyle = { fontWeight: 600, marginTop: 16, marginBottom: 6, display: 'block', fontSize: 14 }

const TYPES = [
  { value: 'complaint', label: 'Complaint', hint: 'Something went wrong with a visit' },
  { value: 'rework', label: 'Rework', hint: 'A service needs to be redone' },
  { value: 'service_quality', label: 'Service quality', hint: 'Feedback about quality' },
  { value: 'other', label: 'Other', hint: 'Anything else' },
]

const MAX_PHOTOS = 5
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']

function isValidUsPhone(input) {
  let digits = String(input || '').replace(/[^\d]/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)
}

const storageKey = (stylistId) => `haird_aftersales_key_${stylistId}`

export default function AfterSalesSubmitPage() {
  const { stylistId } = useParams()

  const [biz, setBiz] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const [form, setForm] = useState({
    name: '', phone: '', email: '', bookingCode: '', service: '', type: '', description: '', confirmed: false,
  })
  const [photos, setPhotos] = useState([]) // { id, file, previewUrl, status: 'pending'|'uploading'|'done'|'failed' }
  const [photoError, setPhotoError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null) // { ticketNumber, photoFailed: boolean }
  const [retryingPhotos, setRetryingPhotos] = useState(false)

  // One idempotency key per submission attempt: kept in localStorage until the
  // server answers, so a lost response / double click / reload never creates a
  // duplicate ticket (the API returns the existing one instead).
  const idempotencyKey = useMemo(() => {
    if (typeof window === 'undefined') return ''
    let key = null
    try {
      key = window.localStorage.getItem(storageKey(stylistId))
    } catch {}
    if (!key) {
      key = crypto.randomUUID()
      try { window.localStorage.setItem(storageKey(stylistId), key) } catch {}
    }
    return key
  }, [stylistId])

  useEffect(() => {
    if (!stylistId) return
    fetch(`/api/book/${stylistId}`)
      .then(async (res) => {
        if (!res.ok) { if (res.status === 404) setNotFound(true); else setLoadFailed(true); return }
        setBiz(await res.json())
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false))
  }, [stylistId])

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const onPickPhotos = (e) => {
    setPhotoError('')
    const files = Array.from(e.target.files || [])
    const room = MAX_PHOTOS - photos.length
    const picked = files.slice(0, Math.max(0, room))
    const rejected = []
    const next = []
    for (const file of picked) {
      if (!ALLOWED_PHOTO_TYPES.includes(file.type.toLowerCase())) { rejected.push(file.name); continue }
      if (file.size > MAX_PHOTO_BYTES) { rejected.push(file.name); continue }
      next.push({ id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), status: 'pending' })
    }
    if (rejected.length) setPhotoError(`Skipped (JPG/PNG/WebP/HEIC only, 5 MB max): ${rejected.join(', ')}`)
    if (files.length > room) setPhotoError((p) => [p, `Up to ${MAX_PHOTOS} photos.`].filter(Boolean).join(' '))
    setPhotos((prev) => [...prev, ...next])
    e.target.value = ''
  }

  const removePhoto = (id) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  const uploadPhotos = async (ticketId, ticketNumber, phone, list) => {
    // Sequential uploads; each one reports its own status back into state.
    let anyFailed = false
    for (const photo of list) {
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'uploading' } : p)))
      try {
        const fd = new FormData()
        fd.append('ticketId', ticketId)
        fd.append('ticketNumber', ticketNumber)
        fd.append('phone', phone)
        fd.append('file', photo.file)
        const res = await fetch('/api/after-sales/upload', { method: 'POST', body: fd })
        if (!res.ok) throw new Error('upload failed')
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'done' } : p)))
      } catch {
        anyFailed = true
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'failed' } : p)))
      }
    }
    return anyFailed
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!form.name.trim()) { setError('Please enter your name.'); return }
    if (!isValidUsPhone(form.phone)) { setError('Please enter a valid US phone number.'); return }
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) { setError('Please enter a valid email address, or leave it empty.'); return }
    if (form.bookingCode && !/^[A-Z0-9]{4,10}$/.test(form.bookingCode.trim().toUpperCase())) { setError('The booking code should be 4-10 letters or numbers, if you have one.'); return }
    if (!form.service.trim()) { setError('Please tell us which service this is about.'); return }
    if (!TYPES.some((t) => t.value === form.type)) { setError('Please choose a request type.'); return }
    if (!form.description.trim()) { setError('Please describe what happened.'); return }
    if (!form.confirmed) { setError('Please confirm the information is accurate before submitting.'); return }

    setSubmitting(true)
    try {
      const res = await fetch('/api/after-sales/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stylistId,
          idempotencyKey,
          name: form.name,
          phone: form.phone,
          email: form.email,
          originalBookingCode: form.bookingCode,
          serviceItem: form.service,
          ticketType: form.type,
          description: form.description,
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Something went wrong. Please try again.'); setSubmitting(false); return }

      // The ticket exists (created now or reused). Clear the idempotency key.
      try { window.localStorage.removeItem(storageKey(stylistId)) } catch {}

      const ticket = data.ticket
      const pending = photos.filter((p) => p.status !== 'done')
      const photoFailed = pending.length ? await uploadPhotos(ticket.id, ticket.ticket_number, form.phone, pending) : false
      setResult({ ticket, ticketNumber: ticket.ticket_number, reused: !!data.reused, photoFailed })
    } catch {
      setError('Network error. Please try again — your request will not be duplicated.')
    }
    setSubmitting(false)
  }

  const retryPhotos = async () => {
    if (!result || retryingPhotos) return
    setRetryingPhotos(true)
    try {
      // The ticket id is kept in result after a successful submit, so failed
      // photos can be retried against the same ticket without creating a new one.
      const ticket = result.ticket
      if (!ticket) return
      const pending = photos.filter((p) => p.status !== 'done')
      const photoFailed = await uploadPhotos(ticket.id, ticket.ticket_number, form.phone, pending)
      setResult((r) => ({ ...r, photoFailed }))
    } finally {
      setRetryingPhotos(false)
    }
  }

  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#999' }}>Loading...</div>
  }
  if (loadFailed) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#666' }}><p>We couldn&apos;t load this page right now.</p></div>
  }
  if (notFound) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#666' }}>This business link isn&apos;t available.</div>
  }

  if (result) {
    return (
      <div style={{ maxWidth: 480, margin: '60px auto', padding: 32, textAlign: 'center' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>✅</div>
        <h1 style={{ fontSize: 22, marginBottom: 8 }}>{result.reused ? 'Request already on file' : 'Request received!'}</h1>
        <p style={{ color: '#666', fontSize: 15 }}>
          {biz?.business_name || 'The shop'} has your request. Please save your ticket number:
        </p>
        <div style={{ margin: '16px 0', fontSize: 20, fontWeight: 800, letterSpacing: 2, fontFamily: 'monospace', color: '#111' }}>
          {result.ticketNumber}
        </div>
        {result.photoFailed && (
          <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: 12, fontSize: 13, color: '#78350f', textAlign: 'left', lineHeight: 1.5 }}>
            <strong>Some photos could not be uploaded.</strong> Your request itself is saved — only the photos are missing.
            <button onClick={retryPhotos} disabled={retryingPhotos} style={{ display: 'block', marginTop: 8, padding: '8px 12px', borderRadius: 8, border: 'none', background: '#111', color: '#fff', fontSize: 13, fontWeight: 600, cursor: retryingPhotos ? 'not-allowed' : 'pointer' }}>
              {retryingPhotos ? 'Retrying…' : 'Retry the remaining photos'}
            </button>
          </div>
        )}
        <p style={{ fontSize: 13, color: '#666', lineHeight: 1.6 }}>
          Track the progress anytime with your ticket number and phone number.
        </p>
        <Link href={`/after-sales/track?ticket=${encodeURIComponent(result.ticketNumber)}`} style={{ display: 'inline-block', marginTop: 8, padding: '10px 18px', borderRadius: 8, background: '#2563eb', color: '#fff', textDecoration: 'none', fontSize: 14, fontWeight: 600 }}>
          Check request status →
        </Link>
        <div style={{ marginTop: 16 }}>
          <button onClick={() => window.location.reload()} style={{ background: 'none', border: 'none', color: '#555', fontSize: 13, textDecoration: 'underline', cursor: 'pointer' }}>
            Submit another request
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: '40px 24px' }}>
      <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.03em', color: '#111', marginBottom: 14 }}>Veloceia.</div>
      <h1 style={{ fontSize: 26, marginBottom: 4 }}>After-sales request</h1>
      <p style={{ color: '#666', fontSize: 14, marginTop: 0 }}>
        For {biz?.business_name || 'this business'} — complaints, reworks, service quality or anything else.
      </p>

      <form onSubmit={handleSubmit}>
        <label style={{ ...labelStyle, marginTop: 0 }}>Your name *</label>
        <input style={inputStyle} maxLength={100} placeholder="Jane Smith" value={form.name} onChange={(e) => set({ name: e.target.value })} required />

        <label style={labelStyle}>Phone number *</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <div style={{ ...inputStyle, width: 64, flex: 'none', textAlign: 'center', background: '#f5f5f5', color: '#444', fontWeight: 600 }} aria-label="Country code">+1</div>
          <input style={{ ...inputStyle, flex: 1, width: 'auto' }} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(555) 123-4567" value={form.phone} onChange={(e) => set({ phone: e.target.value })} required />
        </div>

        <label style={labelStyle}>Email (optional, for the result notice)</label>
        <input style={inputStyle} type="email" maxLength={254} placeholder="you@example.com" value={form.email} onChange={(e) => set({ email: e.target.value })} />

        <label style={labelStyle}>Original booking code (optional)</label>
        <input style={{ ...inputStyle, letterSpacing: 1 }} maxLength={10} placeholder="e.g. 8F3K2P" value={form.bookingCode} onChange={(e) => set({ bookingCode: e.target.value.toUpperCase() })} />

        <label style={labelStyle}>Which service is this about? *</label>
        <input style={inputStyle} maxLength={120} list="as-service-options" placeholder="e.g. Haircut + Color" value={form.service} onChange={(e) => set({ service: e.target.value })} required />
        {(biz?.services || []).length > 0 && (
          <datalist id="as-service-options">
            {biz.services.map((s, i) => (
              <option key={i} value={typeof s === 'string' ? s : s.name} />
            ))}
          </datalist>
        )}

        <label style={labelStyle}>Request type *</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {TYPES.map((t) => (
            <label key={t.value} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 10, border: form.type === t.value ? '1px solid #2563eb' : '1px solid #d1d5db', background: form.type === t.value ? '#eff6ff' : '#fff', cursor: 'pointer' }}>
              <input type="radio" name="ticketType" checked={form.type === t.value} onChange={() => set({ type: t.value })} style={{ accentColor: '#2563eb' }} />
              <span style={{ fontSize: 14 }}>
                <strong>{t.label}</strong>
                <span style={{ color: '#666', display: 'block', fontSize: 12 }}>{t.hint}</span>
              </span>
            </label>
          ))}
        </div>

        <label style={labelStyle}>What happened? *</label>
        <textarea
          style={{ ...inputStyle, height: 110, resize: 'vertical' }}
          maxLength={2000}
          placeholder="Tell us what went wrong, what you expected, and what you'd like the shop to do. Never type card numbers here."
          value={form.description}
          onChange={(e) => set({ description: e.target.value })}
          required
        />

        <label style={labelStyle}>Photos (optional, up to {MAX_PHOTOS})</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {photos.map((p) => (
            <div key={p.id} style={{ position: 'relative', width: 76, height: 76, borderRadius: 10, overflow: 'hidden', border: '1px solid #ddd' }}>
              {/* Local blob preview — not a network image, so next/image has nothing to optimize */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.previewUrl} alt="preview" style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: p.status === 'failed' ? 0.4 : 1 }} />
              {p.status === 'uploading' && <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600 }}>…</div>}
              {p.status === 'done' && <div style={{ position: 'absolute', top: 4, right: 4, background: '#16a34a', color: '#fff', borderRadius: 10, width: 18, height: 18, fontSize: 11, lineHeight: '18px', textAlign: 'center' }}>✓</div>}
              {p.status === 'failed' && <div style={{ position: 'absolute', top: 4, right: 4, background: '#dc2626', color: '#fff', borderRadius: 10, width: 18, height: 18, fontSize: 11, lineHeight: '18px', textAlign: 'center' }}>!</div>}
              <button type="button" onClick={() => removePhoto(p.id)} aria-label="Remove photo" style={{ position: 'absolute', top: 4, left: 4, background: 'rgba(0,0,0,0.6)', color: '#fff', border: 'none', borderRadius: 10, width: 18, height: 18, fontSize: 10, cursor: 'pointer', lineHeight: '18px', textAlign: 'center' }}>✕</button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <label style={{ width: 76, height: 76, borderRadius: 10, border: '1px dashed #bbb', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888', fontSize: 24, cursor: 'pointer' }}>
              +
              <input type="file" accept={ALLOWED_PHOTO_TYPES.join(',')} multiple onChange={onPickPhotos} style={{ display: 'none' }} />
            </label>
          )}
        </div>
        <p style={{ fontSize: 12, color: '#777', margin: '8px 0 0' }}>JPG, PNG, WebP or HEIC · 5 MB each. Photos go to the shop only.</p>
        {photoError && <p style={{ color: '#d93025', fontSize: 13, marginTop: 8 }}>{photoError}</p>}

        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', marginTop: 18 }}>
          <input type="checkbox" checked={form.confirmed} onChange={(e) => set({ confirmed: e.target.checked })} style={{ marginTop: 3 }} required />
          <span style={{ fontSize: 13, color: '#222', lineHeight: 1.5 }}>
            I confirm the information above is accurate, and I understand {biz?.business_name || 'the shop'} will contact me about this request. A rework request does not book or reserve a new appointment.
          </span>
        </label>

        {error && <p style={{ color: '#d93025', fontSize: 13, marginTop: 12 }}>{error}</p>}

        <button type="submit" disabled={submitting} style={{ width: '100%', marginTop: 20, padding: 14, background: submitting ? '#999' : '#2563eb', color: '#fff', border: 'none', borderRadius: 8, fontSize: 16, fontWeight: 600, cursor: submitting ? 'not-allowed' : 'pointer' }}>
          {submitting ? 'Sending…' : 'Submit request'}
        </button>
      </form>

      <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid #eee', textAlign: 'center' }}>
        <Link href="/after-sales/track" style={{ color: '#555', fontSize: 13, textDecoration: 'underline' }}>
          Already submitted? Check your request status
        </Link>
      </div>
    </div>
  )
}

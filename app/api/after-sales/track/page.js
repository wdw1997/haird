'use client'
import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'

// Customer progress tracking: ticket number + phone number, never the id.
// Only the customer-facing fields come back from the API; internal notes and
// personal data are never shown here.

const inputStyle = { padding: 12, borderRadius: 8, border: '1px solid #ccc', width: '100%', fontSize: 15, boxSizing: 'border-box', background: '#fff' }
const labelStyle = { fontWeight: 600, marginTop: 14, marginBottom: 6, display: 'block', fontSize: 14 }

const STATUS_STEPS = ['pending', 'in_progress', 'resolved', 'closed']
const STATUS_LABELS = { pending: 'Pending', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' }

function isValidUsPhone(input) {
  let digits = String(input || '').replace(/[^\d]/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)
}

function TrackContent() {
  const searchParams = useSearchParams()
  const [ticketNumber, setTicketNumber] = useState(() => String(searchParams.get('ticket') || '').toUpperCase())
  const [phone, setPhone] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [ticket, setTicket] = useState(null)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setTicket(null)

    const code = ticketNumber.trim().toUpperCase()
    if (!/^AS-[A-Z0-9]{4,10}$/.test(code)) { setError('Please enter your ticket number (e.g. AS-8F3K2P).'); return }
    if (!isValidUsPhone(phone)) { setError('Please enter a valid US phone number.'); return }

    setLoading(true)
    try {
      const res = await fetch('/api/after-sales/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketNumber: code, phone }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Could not look up the request.'); return }
      setTicket(data.ticket)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const stepIndex = ticket ? STATUS_STEPS.indexOf(ticket.status) : -1
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : null)

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: '40px 24px' }}>
      <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.03em', color: '#111', marginBottom: 14 }}>Veloceia.</div>
      <h1 style={{ fontSize: 26, marginBottom: 4 }}>Check your request</h1>
      <p style={{ color: '#666', fontSize: 14, marginTop: 0 }}>
        Enter the ticket number you received and the phone number you used.
      </p>

      <form onSubmit={handleSubmit} style={{ marginTop: 8 }}>
        <label style={labelStyle}>Ticket number</label>
        <input
          style={{ ...inputStyle, letterSpacing: 1, fontFamily: 'monospace' }}
          maxLength={12}
          placeholder="AS-8F3K2P"
          value={ticketNumber}
          onChange={(e) => setTicketNumber(e.target.value.toUpperCase())}
          required
        />
        <label style={labelStyle}>Phone number</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <div style={{ ...inputStyle, width: 64, flex: 'none', textAlign: 'center', background: '#f5f5f5', color: '#444', fontWeight: 600 }} aria-label="Country code">+1</div>
          <input
            style={{ ...inputStyle, flex: 1, width: 'auto' }}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(555) 123-4567"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </div>

        {error && <p style={{ color: '#d93025', fontSize: 13, marginTop: 12 }}>{error}</p>}

        <button type="submit" disabled={loading} style={{ width: '100%', marginTop: 18, padding: 14, background: loading ? '#999' : '#111', color: '#fff', border: 'none', borderRadius: 8, fontSize: 16, fontWeight: 600, cursor: loading ? 'not-allowed' : 'pointer' }}>
          {loading ? 'Looking up…' : 'Check status'}
        </button>
      </form>

      {ticket && (
        <div style={{ marginTop: 24, border: '1px solid #e5e5e5', borderRadius: 14, padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <strong style={{ fontSize: 16 }}>{ticket.ticket_number}</strong>
            <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', padding: '3px 8px', borderRadius: 6, background: ticket.status === 'closed' ? '#f1f5f9' : ticket.status === 'resolved' ? '#dcfce7' : ticket.status === 'in_progress' ? '#dbeafe' : '#fef3c7', color: ticket.status === 'closed' ? '#475569' : ticket.status === 'resolved' ? '#166534' : ticket.status === 'in_progress' ? '#1d4ed8' : '#92400e' }}>
              {ticket.status_label}
            </span>
          </div>

          {/* Progress steps */}
          <div style={{ display: 'flex', marginTop: 16, gap: 4 }}>
            {STATUS_STEPS.map((step, i) => (
              <div key={step} style={{ flex: 1, textAlign: 'center' }}>
                <div style={{ height: 6, borderRadius: 3, background: i <= stepIndex ? '#2563eb' : '#e5e5e5' }} />
                <div style={{ fontSize: 10, color: i <= stepIndex ? '#2563eb' : '#999', marginTop: 4 }}>{STATUS_LABELS[step]}</div>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 16, fontSize: 14, color: '#333', lineHeight: 1.6 }}>
            <div><span style={{ color: '#888' }}>Type:</span> {ticket.ticket_type}</div>
            {ticket.service_item && <div><span style={{ color: '#888' }}>Service:</span> {ticket.service_item}</div>}
            {ticket.attachment_count > 0 && <div><span style={{ color: '#888' }}>Photos on file:</span> {ticket.attachment_count}</div>}
            <div><span style={{ color: '#888' }}>Submitted:</span> {when(ticket.created_at) || '—'}</div>
            {ticket.updated_at && ticket.updated_at !== ticket.created_at && <div><span style={{ color: '#888' }}>Last update:</span> {when(ticket.updated_at)}</div>}
          </div>

          {ticket.resolution && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: 14, color: '#166534', lineHeight: 1.6 }}>
              <strong>Result from the shop:</strong>
              <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{ticket.resolution}</p>
            </div>
          )}

          <p style={{ fontSize: 12, color: '#888', marginTop: 14, lineHeight: 1.5 }}>
            If anything is wrong with this request, please contact the shop directly — this page only shows progress.
          </p>
        </div>
      )}

      <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid #eee', textAlign: 'center' }}>
        <Link href="/" style={{ color: '#555', fontSize: 13, textDecoration: 'underline' }}>Back to home</Link>
      </div>
    </div>
  )
}

export default function AfterSalesTrackPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: '#999' }}>Loading...</div>}>
      <TrackContent />
    </Suspense>
  )
}

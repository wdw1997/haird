'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase-client'
import { ALLOWED_TRANSITIONS, STATUS_LABELS, TYPE_LABELS, canTransition } from '@/lib/after-sales-shared'

// Salon owner's after-sales dashboard: stats, search, filters, detail view,
// photo viewing (signed URLs), status transitions, notes/resolution and
// notification history with retry. Live updates come from Supabase Realtime
// (INSERT events scoped to this salon's stylist_id), with reconnection.

const STATUS_STYLE = {
  pending: 'bg-amber-100 text-amber-800',
  in_progress: 'bg-blue-100 text-blue-800',
  resolved: 'bg-green-100 text-green-800',
  closed: 'bg-gray-200 text-gray-600',
}

function StatusBadge({ status }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${STATUS_STYLE[status] || 'bg-gray-100 text-gray-600'}`}>
      {STATUS_LABELS[status] || status}
    </span>
  )
}

function useAfterSalesRealtime(stylistId, onInsert) {
  const onInsertRef = useRef(onInsert)

  useEffect(() => {
    onInsertRef.current = onInsert
  }, [onInsert])

  useEffect(() => {
    if (!stylistId) return
    let closed = false
    let timer = null
    let channel = null
    let attempt = 0

    const connect = () => {
      if (closed) return
      if (channel) supabase.removeChannel(channel)
      channel = supabase
        .channel(`after-sales-owner-${stylistId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'after_sales_tickets', filter: `stylist_id=eq.${stylistId}` },
          (payload) => { if (!closed && payload?.new) onInsertRef.current?.(payload.new) }
        )
        .subscribe((status) => {
          // supabase-js v2 reconnects the socket itself; CHANNEL_ERROR means the
          // channel is dead — resubscribe with a small backoff.
          if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') && !closed) {
            attempt = Math.min(attempt + 1, 6)
            timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempt))
          }
        })
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      if (channel) supabase.removeChannel(channel)
    }
  }, [stylistId])
}

function TicketDetail({ ticketId, onClose, onSaved }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState(null) // { ticket, notifications }
  const [refresh, setRefresh] = useState(0)
  const [status, setStatus] = useState('')
  const [ownerNote, setOwnerNote] = useState('')
  const [resolution, setResolution] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [opening, setOpening] = useState(null) // attachment path being opened
  const [resending, setResending] = useState(false)
  const [resendMsg, setResendMsg] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) { if (!cancelled) setError('Please log in first.'); return }
        const res = await fetch(`/api/after-sales/${ticketId}`, { headers: { Authorization: `Bearer ${session.access_token}` } })
        const json = await res.json()
        if (!res.ok) { if (!cancelled) setError(json.error || 'Could not load the request.'); return }
        if (cancelled) return
        setDetail(json)
        setStatus(json.ticket.status)
        setOwnerNote(json.ticket.owner_note || '')
        setResolution(json.ticket.resolution || '')
        setError('')
      } catch {
        if (!cancelled) setError('Network error. Please try again.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [ticketId, refresh])

  const allowed = ALLOWED_TRANSITIONS[status] || []

  const save = async () => {
    setSaveError('')
    if (status !== detail?.ticket?.status && !canTransition(detail.ticket.status, status)) {
      setSaveError('That status change is not allowed from the current status.')
      return
    }
    setSaving(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/after-sales/${ticketId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        // Send status only when it changed: the API rejects same-status transitions.
        body: JSON.stringify({ status: status === detail.ticket.status ? undefined : status, ownerNote, resolution }),
      })
      const json = await res.json()
      if (!res.ok) { setSaveError(json.error || 'Could not save the change.'); setSaving(false); return }
      onSaved?.(json.ticket)
      setRefresh((r) => r + 1)
    } catch {
      setSaveError('Network error. Please try again.')
    }
    setSaving(false)
  }

  const openAttachment = async (path) => {
    setOpening(path)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/after-sales/${ticketId}/attachment?path=${encodeURIComponent(path)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      const json = await res.json()
      if (!res.ok || !json.url) { setSaveError(json.error || 'Could not open the photo.'); return }
      window.open(json.url, '_blank', 'noopener,noreferrer')
    } catch {
      setSaveError('Network error. Please try again.')
    } finally {
      setOpening(null)
    }
  }

  const resend = async () => {
    setResending(true)
    setResendMsg('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/after-sales/${ticketId}/resend`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      const json = await res.json()
      setResendMsg(json.ok && json.sent ? 'Email sent.' : json.error || 'Email could not be sent.')
      if (json.ok) setRefresh((r) => r + 1)
    } catch {
      setResendMsg('Network error.')
    } finally {
      setResending(false)
    }
  }

  const t = detail?.ticket
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-mono text-lg font-bold tracking-wider text-gray-900">{t?.ticket_number || '…'}</div>
            {t && <div className="mt-1"><StatusBadge status={t.status} /></div>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Close">✕</button>
        </div>

        {loading && <p className="mt-6 text-sm text-gray-500">Loading…</p>}
        {error && <p className="mt-6 text-sm text-red-600">{error}</p>}

        {t && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm sm:grid-cols-2">
              <div><span className="text-gray-500">Type:</span> {TYPE_LABELS[t.ticket_type] || t.ticket_type}</div>
              <div><span className="text-gray-500">Submitted:</span> {when(t.created_at)}</div>
              <div><span className="text-gray-500">Name:</span> {t.customer_name || '—'}</div>
              <div><span className="text-gray-500">Phone:</span> {t.phone_number || '—'}</div>
              <div><span className="text-gray-500">Service:</span> {t.service_item || '—'}</div>
              {t.original_booking_code && <div><span className="text-gray-500">Booking code:</span> {t.original_booking_code}</div>}
              {t.email && <div><span className="text-gray-500">Email:</span> {t.email}</div>}
              <div><span className="text-gray-500">Source:</span> {t.source}</div>
              {t.resolved_at && <div><span className="text-gray-500">Resolved:</span> {when(t.resolved_at)}</div>}
              {t.closed_at && <div><span className="text-gray-500">Closed:</span> {when(t.closed_at)}</div>}
            </div>

            <div>
              <div className="mb-1 text-sm font-semibold text-gray-900">Customer description</div>
              <p className="whitespace-pre-wrap rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800">{t.description}</p>
            </div>

            {t.attachments.length > 0 && (
              <div>
                <div className="mb-2 text-sm font-semibold text-gray-900">Photos ({t.attachments.length})</div>
                <div className="flex flex-wrap gap-2">
                  {t.attachments.map((a) => (
                    <button
                      key={a.path}
                      onClick={() => openAttachment(a.path)}
                      disabled={opening === a.path}
                      className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                    >
                      {opening === a.path ? 'Opening…' : `📷 ${a.path.split('/').pop()}`}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-400">Opens a private, time-limited link in a new tab.</p>
              </div>
            )}

            <div>
              <label className="mb-1 block text-sm font-semibold text-gray-900">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value={t.status}>{STATUS_LABELS[t.status]} (current)</option>
                {allowed.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
              </select>
              {allowed.length === 0 && t.status !== 'closed' && (
                <p className="mt-1 text-xs text-gray-400">This request has reached its final status.</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-sm font-semibold text-gray-900">Internal note (only you see this)</label>
              <textarea
                value={ownerNote}
                onChange={(e) => setOwnerNote(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Notes for yourself — never shown to the customer."
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-semibold text-gray-900">Resolution shown to the customer</label>
              <textarea
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="e.g. We will redo the cut free of charge this week. This text becomes visible to the customer."
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </div>

            {saveError && <p className="text-sm text-red-600">{saveError}</p>}

            <div className="flex items-center gap-3">
              <button
                onClick={save}
                disabled={saving}
                className="rounded-lg bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save changes'}
              </button>
              <button onClick={resend} disabled={resending} className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                {resending ? 'Sending…' : 'Resend owner email'}
              </button>
              {resendMsg && <span className="text-xs text-gray-500">{resendMsg}</span>}
            </div>

            {detail.notifications.length > 0 && (
              <div>
                <div className="mb-2 text-sm font-semibold text-gray-900">Notification history</div>
                <div className="space-y-1.5">
                  {detail.notifications.map((n) => (
                    <div key={n.id} className="flex items-start justify-between gap-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600">
                      <div>
                        <span className="font-semibold text-gray-800">{n.kind.replace('_', ' ')}</span> → {n.recipient || '—'}
                        <div className="text-gray-400">{n.subject}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className={n.status === 'sent' ? 'text-green-700' : n.status === 'failed' ? 'text-red-600' : 'text-gray-500'}>
                          {n.status === 'sent' ? '✓ sent' : n.status === 'failed' ? '✗ failed' : n.status}
                        </span>
                        {n.status === 'failed' && n.error && <div className="max-w-[220px] truncate text-gray-400" title={n.error}>{n.error}</div>}
                        <div className="text-gray-400">{when(n.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function AfterSalesPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [data, setData] = useState({ stats: { total: 0, pending: 0, in_progress: 0, resolved: 0, closed: 0 }, tickets: [], stylistId: null })
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [detailId, setDetailId] = useState(null)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) { if (!cancelled) { setError('Please log in first.'); setLoading(false) } return }
        const params = new URLSearchParams()
        if (debouncedSearch) params.set('search', debouncedSearch)
        if (statusFilter) params.set('status', statusFilter)
        if (typeFilter) params.set('type', typeFilter)
        const res = await fetch(`/api/after-sales?${params.toString()}`, { headers: { Authorization: `Bearer ${session.access_token}` } })
        const json = await res.json()
        if (!res.ok) { if (!cancelled) setError(json.error || 'Could not load after-sales requests.'); return }
        if (!cancelled) { setData(json); setError('') }
      } catch {
        if (!cancelled) setError('Network error. Please try again.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [debouncedSearch, statusFilter, typeFilter, refreshKey])

  const handleInsert = useCallback((row) => {
    setData((d) => {
      if (!d) return d
      const pending = row?.status === 'pending' ? 1 : 0
      return { ...d, stats: { ...d.stats, total: d.stats.total + 1, pending: d.stats.pending + pending } }
    })
    setFlash(true)
    setTimeout(() => setFlash(false), 6000)
    setRefreshKey((k) => k + 1)
  }, [])

  useAfterSalesRealtime(data.stylistId, handleInsert)

  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')

  const stats = [
    { label: 'Pending', value: data.stats.pending, key: 'pending' },
    { label: 'In progress', value: data.stats.in_progress, key: 'in_progress' },
    { label: 'Resolved', value: data.stats.resolved, key: 'resolved' },
    { label: 'Closed', value: data.stats.closed, key: 'closed' },
  ]

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center justify-between">
          <Link href="/settings" className="text-sm text-gray-500 hover:text-gray-800">← Back to Settings</Link>
          {flash && <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800">● New request just arrived</span>}
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-bold text-gray-900">After-sales requests</h1>
          <span className="text-sm text-gray-500">{data.stats.total} total</span>
        </div>
        <p className="mt-1 text-sm text-gray-500">Complaints, reworks and quality feedback from your booking page. Live badge updates as new requests come in.</p>

        {loading && <p className="mt-6 text-sm text-gray-500">Loading…</p>}
        {error && <p className="mt-6 text-sm text-red-600">{error}</p>}

        {!loading && !error && (
          <>
            {/* Stats cards */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stats.map((s) => (
                <button
                  key={s.key}
                  onClick={() => setStatusFilter(statusFilter === s.key ? '' : s.key)}
                  className={`rounded-2xl border p-4 text-left transition ${statusFilter === s.key ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}
                >
                  <div className="text-2xl font-bold text-gray-900">{s.value}</div>
                  <div className="mt-0.5 text-xs text-gray-500">{s.label} {statusFilter === s.key ? '· filtering' : ''}</div>
                </button>
              ))}
            </div>

            {/* Search + filters */}
            <div className="mt-5 flex flex-wrap gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ticket, name, phone, service…"
                className="min-w-[200px] flex-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm"
              />
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm">
                <option value="">All statuses</option>
                {['pending', 'in_progress', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
              </select>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm">
                <option value="">All types</option>
                {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>

            {/* List */}
            <div className="mt-4 space-y-3">
              {data.tickets.length === 0 && (
                <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
                  No after-sales requests {search || statusFilter || typeFilter ? 'match these filters' : 'yet'}.
                </div>
              )}
              {data.tickets.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDetailId(t.id)}
                  className="block w-full rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-sm transition hover:border-gray-300"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold tracking-wider text-gray-900">{t.ticket_number}</span>
                        <StatusBadge status={t.status} />
                      </div>
                      <div className="mt-1 truncate text-sm text-gray-700">
                        {TYPE_LABELS[t.ticket_type] || t.ticket_type} · {t.service_item || 'No service'} · {t.customer_name || t.phone_number || '—'}
                      </div>
                      {t.description && <div className="mt-1 line-clamp-1 text-xs text-gray-400">{t.description}</div>}
                    </div>
                    <div className="shrink-0 text-right text-xs text-gray-400">
                      <div>{when(t.created_at)}</div>
                      {t.attachments_count > 0 && <div className="mt-1">📷 {t.attachments_count}</div>}
                    </div>
                  </div>
                </button>
              ))}
              {data.truncated && <p className="text-center text-xs text-gray-400">Showing the most recent requests. Use search or filters to narrow down.</p>}
            </div>
          </>
        )}
      </div>

      {detailId && (
        <TicketDetail
          ticketId={detailId}
          onClose={() => setDetailId(null)}
          onSaved={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </div>
  )
}

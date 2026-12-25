'use client'
// Barber's walk-in line board.
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase-client'
import { formatWaitingTime } from '@/lib/queue-wait.mjs'

const big = 'appearance-none rounded-lg px-4 py-3 text-[15px] font-semibold disabled:opacity-50'
const solid = `${big} bg-[#7a2e3a] text-[#fbf7f4] active:bg-[#5e2129]`
const ghost = `${big} border border-[#d6c9c0] bg-[#ffffff] text-[#211b1c] shadow-xs active:bg-[#f3ece7]`
const input = 'w-full appearance-none rounded-lg border border-[#d6c9c0] bg-[#ffffff] px-3.5 py-2.5 text-[16px] text-[#211b1c]'
const EMPTY = { name: '', phone: '', service: '', party: 1 }
const STATE = { open: 'Open', off: 'Off', paused: 'Paused', closed_today: 'Closed today', outside_hours: 'Outside line hours' }
const LABEL = { waiting: 'Waiting', called: 'Called', in_service: 'In the chair', skipped: 'Skipped' }

async function api(method, body) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('login')
  const res = await fetch('/api/queue/board', {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error)
  return json
}

export default function QueueBoard() {
  const [data, setData] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [now, setNow] = useState(0)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await api('GET'))
      setNow(Date.now())
    } catch (err) {
      setMessage(err.message)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(() => {
      if (!document.hidden) load()
    }, 20000)
    return () => clearInterval(timer)
  }, [load])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  const act = async (action, extra = {}) => {
    if (action === 'slower' || action === 'clear_delay') {
      const previousData = data
      const previousDelay = previousData?.delay || 0
      const nextDelay = action === 'slower' ? Math.min(previousDelay + 10, 240) : 0
      const delta = nextDelay - previousDelay
      setMessage('')
      if (previousData) {
        setData({
          ...previousData,
          delay: nextDelay,
          estimate: {
            ...previousData.estimate,
            low: Math.max(0, previousData.estimate.low + delta),
            high: Math.max(0, previousData.estimate.high + delta),
          },
        })
      }
      try {
        await api('POST', { action, ...extra })
        return true
      } catch (err) {
        setData(previousData)
        setMessage(err.message)
        return false
      }
    }
    setBusy(true)
    setMessage('')
    let ok = false
    try {
      await api('POST', { action, ...extra })
      ok = true
    } catch (err) {
      setMessage(err.message)
    }
    await load()
    setBusy(false)
    return ok
  }

  const copyBookingLink = async () => {
    if (!data?.stylistId) return
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/book/${data.stylistId}`)
      setCopied(true)
    } catch {
      setMessage('Could not copy the booking link.')
    }
  }

  if (message === 'login') {
    return <div className="min-h-screen bg-[#fbf7f4] p-8 text-center text-[#211b1c]"><Link className="underline" href="/login">Log in to see your line</Link></div>
  }

  const rank = { in_service: 0, called: 1, waiting: 2, skipped: 3 }
  const tickets = [...(data?.tickets || [])].sort((a, b) => rank[a.status] - rank[b.status] || a.seq - b.seq)
  const late = (t) => t.status === 'called' && now - new Date(t.called_at).getTime() > data.timeout * 60000

  return (
    <div className="min-h-screen bg-[#fbf7f4] px-4 py-6 text-[#211b1c]">
      <main className="mx-auto max-w-lg space-y-4">
        <div className="flex items-baseline justify-between">
          <h1 className="font-display text-[26px] font-semibold">Walk-in line</h1>
          <span className="space-x-3 text-[13px] underline"><Link href="/">Home</Link><Link href="/settings?tab=tools">Settings and QR code</Link></span>
        </div>
        <button type="button" disabled={!data?.stylistId} onClick={copyBookingLink} className={`${ghost} w-full`}>
          {copied ? 'Booking link copied ✓' : 'Copy booking link'}
        </button>
        {message && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-[14px] text-amber-900">{message}</p>}
        {!data ? <p className="text-[#8a7b74]">Loading...</p> : (
          <>
            <p className="text-[15px]">
              {STATE[data.state]}. {data.waiting} waiting, new arrivals about {data.estimate.low}–{data.estimate.high} min
              {data.delay > 0 && ` (includes ${data.delay} min delay)`}.
            </p>
            <button disabled={busy} onClick={() => act('call_next')} className={`${solid} w-full !py-4 !text-[18px]`}>Call next</button>

            <ul className="space-y-3">
              {tickets.length === 0 && <li className="rounded-xl border border-dashed border-[#d6c9c0] p-6 text-center text-[#8a7b74]">No one is in line. Add a walk-in below.</li>}
              {tickets.map(t => (
                <li key={t.id} className={`rounded-xl border bg-white p-4 ${t.status === 'called' ? 'border-[#7a2e3a]' : 'border-[#d6c9c0]'} ${t.status === 'skipped' ? 'opacity-60' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[17px] font-semibold">{t.name}{t.party_size > 1 && ` × ${t.party_size}`}</div>
                      <div className="text-[13px] text-[#8a7b74]">{t.service_name || 'No service chosen'}</div>
                      {t.phone_number && <a className="text-[13px] underline" href={`tel:${t.phone_number}`}>{t.phone_number}</a>}
                    </div>
                    <div className="text-right">
                      <div className="font-display text-[24px] font-semibold tracking-widest">{t.code}</div>
                      <div className={`text-[12px] ${late(t) ? 'font-semibold text-red-700' : 'text-[#8a7b74]'}`}>{late(t) ? 'Late, your call' : LABEL[t.status]}</div>
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-3">
                    <span className="whitespace-nowrap text-[12px] font-semibold uppercase tracking-wide text-[#8a7b74]">Waiting Time</span>
                    <span className="whitespace-nowrap text-[15px] font-semibold tabular-nums">{formatWaitingTime(t, now)}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {['waiting', 'called'].includes(t.status) && <button disabled={busy} className={solid} onClick={() => act('start', { id: t.id })}>Start cut</button>}
                    {['waiting', 'called'].includes(t.status) && <button disabled={busy} className={ghost} onClick={() => act('skip', { id: t.id })}>No-show / skip</button>}
                    {t.status === 'in_service' && <button disabled={busy} className={`${solid} col-span-2`} onClick={() => act('done', { id: t.id })}>Done</button>}
                    {['called', 'skipped'].includes(t.status) && <button disabled={busy} className={`${ghost} col-span-2`} onClick={() => act('undo', { id: t.id })}>Put back in line</button>}
                  </div>
                </li>
              ))}
            </ul>

            <div className="grid grid-cols-2 gap-2">
              <button disabled={busy} className={ghost} onClick={() => act(['paused', 'closed_today'].includes(data.state) ? 'resume' : 'pause')}>
                {['paused', 'closed_today'].includes(data.state) ? 'Reopen line' : 'Pause line'}
              </button>
              <button disabled={busy} className={ghost} onClick={() => window.confirm('Stop taking new people for the rest of today?') && act('close_today')}>Close for today</button>
              <button disabled={busy} className={ghost} onClick={() => act('slower')}>Running slow, add 10 min</button>
              <button disabled={busy || !data.delay} className={ghost} onClick={() => act('clear_delay')}>Clear delay</button>
            </div>

            <form
              className="space-y-2 rounded-xl border border-[#d6c9c0] bg-white p-4"
              onSubmit={async (e) => { e.preventDefault(); if (await act('add', form)) setForm(EMPTY) }}
            >
              <h2 className="font-display text-[16px] font-semibold">Add a walk-in at the counter</h2>
              <input className={input} required placeholder="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <input className={input} type="tel" placeholder="Phone (optional)" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
              <div className="flex gap-2">
                <select className={input} aria-label="Service" value={form.service} onChange={e => setForm({ ...form, service: e.target.value })}>
                  <option value="">Service</option>
                  {data.services.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
                </select>
                <select className={`${input} !w-24`} aria-label="People" value={form.party} onChange={e => setForm({ ...form, party: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <button disabled={busy} className={`${ghost} w-full`}>Add to line</button>
            </form>
          </>
        )}
      </main>
    </div>
  )
}

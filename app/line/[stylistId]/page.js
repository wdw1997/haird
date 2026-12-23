'use client'
// Customer's walk-in line page: join, then watch your spot.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'

const input = 'w-full rounded-lg border border-line bg-white px-3.5 py-3 text-[16px] text-ink outline-none focus:border-oxblood focus:ring-2 focus:ring-oxblood/10'
const button = 'w-full rounded-lg bg-oxblood px-5 py-3.5 text-[16px] font-semibold text-porcelain disabled:opacity-50'
const CLOSED_TEXT = {
  off: "This shop isn't using an online line.",
  paused: 'The line is paused. Check back shortly.',
  closed_today: 'The line is closed for today.',
  outside_hours: "The line isn't taking new people at this hour.",
}
const store = {
  get: (key) => { try { return localStorage.getItem(key) || '' } catch { return '' } },
  set: (key, value) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key) } catch {} },
}

export default function LinePage() {
  const { stylistId } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [ids, setIds] = useState(null) // { ticket, code }
  const [form, setForm] = useState({ name: '', phone: '', services: [], party: 1 })
  const [busy, setBusy] = useState(false)
  const [soundOn, setSoundOn] = useState(false)
  const audio = useRef(null)

  useEffect(() => {
    const fromQr = new URLSearchParams(window.location.search).get('k')
    if (fromQr) store.set(`haird_line_code_${stylistId}`, fromQr)
    setIds({ ticket: store.get(`haird_line_${stylistId}`), code: fromQr || store.get(`haird_line_code_${stylistId}`) })
  }, [stylistId])

  const ring = useCallback(() => {
    navigator.vibrate?.([400, 150, 400, 150, 400])
    const ctx = audio.current
    if (!ctx) return
    ctx.resume()
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = 880
      gain.gain.value = 0.3
      osc.connect(gain).connect(ctx.destination)
      osc.start(ctx.currentTime + i * 0.45)
      osc.stop(ctx.currentTime + i * 0.45 + 0.3)
    }
  }, [])

  // Browsers only allow sound after a tap, so this runs from a button.
  const enableSound = () => {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    audio.current = audio.current || new Ctx()
    audio.current.resume()
    navigator.wakeLock?.request('screen').catch(() => {})
    setSoundOn(true)
  }

  const load = useCallback(async () => {
    if (!ids) return
    try {
      const query = new URLSearchParams({ t: ids.ticket, k: ids.code })
      const res = await fetch(`/api/queue/${stylistId}?${query}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) return setError(json.error)
      setData(json)
      setError('')
      if (json.ticket?.status === 'called') ring()
    } catch {
      setError('No connection. Trying again shortly.')
    }
  }, [ids, stylistId, ring])

  useEffect(() => {
    load()
    const timer = setInterval(load, 20000)
    document.addEventListener('visibilitychange', load)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', load) }
  }, [load])

  const join = async (e) => {
    e.preventDefault()
    enableSound()
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/queue/${stylistId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, k: ids.code }),
      })
      const json = await res.json()
      if (!res.ok) setError(json.error)
      else {
        store.set(`haird_line_${stylistId}`, json.ticketId)
        setIds({ ...ids, ticket: json.ticketId })
      }
    } catch {
      setError('No connection. Please try again.')
    }
    setBusy(false)
  }

  const forget = () => {
    store.set(`haird_line_${stylistId}`, '')
    setIds({ ...ids, ticket: '' })
  }

  const leave = async () => {
    if (!window.confirm('Leave the line? You will lose your spot.')) return
    const res = await fetch(`/api/queue/${stylistId}?t=${ids.ticket}`, { method: 'DELETE' }).catch(() => null)
    if (res?.ok) forget()
    else setError('Could not leave the line. Please try again.')
  }

  const ticket = data?.ticket
  const waitText = data && `about ${data.estimate.low}–${data.estimate.high} minutes`
  const finished = ticket && !['waiting', 'called', 'in_service'].includes(ticket.status)
  const toggle = (name) => setForm(f => ({ ...f, services: f.services.includes(name) ? f.services.filter(s => s !== name) : [...f.services, name] }))

  return (
    <div className="min-h-screen bg-porcelain px-5 py-8 text-ink">
      <main className="mx-auto max-w-md">
        <h1 className="font-display text-[26px] font-semibold">{data?.business_name || 'Walk-in line'}</h1>
        {error && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-[14px] text-amber-900">{error}</p>}
        {!data && !error && <p className="mt-6 text-mute">Loading...</p>}

        {ticket && (
          <section aria-live="polite" className={`mt-6 rounded-2xl border p-6 text-center ${ticket.status === 'called' ? 'border-oxblood bg-oxblood text-porcelain' : 'border-line bg-white'}`}>
            <p className="text-[14px]">Your number</p>
            <p className="font-display text-[72px] font-semibold leading-none tracking-widest">{ticket.code}</p>
            <p className="mt-4 text-[20px] font-semibold">
              {ticket.status === 'called' ? 'Please come in now'
                : ticket.status === 'in_service' ? "You're in the chair"
                : ticket.status === 'done' ? 'All done. Thanks for coming.'
                : ticket.status === 'skipped' ? 'We missed you. Ask at the counter.'
                : finished ? 'This spot is no longer active.'
                : data.ahead === 0 ? "You're next" : `${data.ahead} ahead of you`}
            </p>
            {ticket.status === 'waiting' && (
              <p className="mt-1 text-[14px] text-mute">Wait is {waitText}. An estimate only. Booked appointments go first.</p>
            )}
          </section>
        )}

        {ticket && !finished && ticket.status !== 'in_service' && (
          <div className="mt-4 space-y-3">
            {!soundOn && <button onClick={() => { enableSound(); ring() }} className={button}>Turn on sound alert</button>}
            <p className="text-[13px] text-mute">Keep this page open with the screen on. We don&apos;t send texts, and a locked phone may not ring.</p>
            <button onClick={leave} className="w-full py-2 text-[14px] underline">Leave the line</button>
          </div>
        )}
        {finished && <button onClick={forget} className="mt-4 w-full py-2 text-[14px] underline">Back to the line</button>}

        {data && !ticket && (
          data.state !== 'open' ? <p className="mt-6 text-[17px]">{CLOSED_TEXT[data.state]}</p> : (
            <>
              <p className="mt-2 text-[17px]">{data.ahead} waiting, {waitText}</p>
              <p className="text-[13px] text-mute">An estimate only. Booked appointments go first.</p>
              {!data.can_join ? <p className="mt-6">Scan the QR code at the shop to join the line.</p> : (
                <form onSubmit={join} className="mt-6 space-y-3">
                  <input className={input} required maxLength={40} placeholder="Your name" autoComplete="given-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
                  <input className={input} required type="tel" placeholder="US phone number" autoComplete="tel-national" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
                  {data.services.length > 0 && (
                    <fieldset>
                      <legend className="mb-2 text-[14px] font-medium">What are you getting?</legend>
                      <div className="flex flex-wrap gap-2">
                        {data.services.map(s => (
                          <button key={s.name} type="button" aria-pressed={form.services.includes(s.name)} onClick={() => toggle(s.name)}
                            className={`rounded-full border px-4 py-2 text-[14px] ${form.services.includes(s.name) ? 'border-oxblood bg-oxblood text-porcelain' : 'border-line bg-white'}`}>
                            {s.name}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <label className="block text-[14px] font-medium">How many people?
                    <select className={`${input} mt-1`} value={form.party} onChange={e => setForm({ ...form, party: Number(e.target.value) })}>
                      {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <button type="submit" disabled={busy} className={button}>{busy ? 'Joining...' : 'Join the line'}</button>
                  <p className="text-[12px] text-mute">
                    Your name and number are only used for this line and deleted after 7 days. <a className="underline" href="/privacy">Privacy Policy</a>
                  </p>
                </form>
              )}
            </>
          )
        )}
      </main>
    </div>
  )
}

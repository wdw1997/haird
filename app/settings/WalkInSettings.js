'use client'
// "Walk-in line" card in Settings. Saves on its own, apart from the main form.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import qrcode from 'qrcode-generator'
import { supabase } from '@/lib/supabase-client'

const input = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-[15px] text-ink'
const btn = 'rounded-lg border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink'
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const NUMBERS = [
  ['chairs', 'Chairs taking walk-ins', 1, 20],
  ['max_people', 'Most people in line', 1, 100],
  ['call_timeout_min', 'Mark as late after (min)', 1, 60],
  ['stop_before_close_min', 'Stop joining before closing (min)', 0, 240],
]

async function api(method, body) {
  const { data: { session } } = await supabase.auth.getSession()
  const res = await fetch('/api/queue/settings', {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error)
  return json
}

export default function WalkInSettings() {
  const [stylistId, setStylistId] = useState('')
  const [s, setS] = useState(null)
  const [savedCode, setSavedCode] = useState('')
  const [status, setStatus] = useState('')

  const apply = (data) => {
    setStylistId(data.stylistId)
    setS({ ...data.settings, chairs: data.settings.chairs ?? '' })
    setSavedCode(data.settings.shop_code)
  }

  useEffect(() => { api('GET').then(apply).catch(err => setStatus(err.message)) }, [])

  const save = async (body, done) => {
    setStatus('Saving...')
    try {
      apply(await api('PUT', body))
      setStatus(done)
    } catch (err) {
      setStatus(err.message)
    }
  }

  if (!s) return <div className="rounded-xl border border-line bg-white p-5 text-[13px] text-mute">{status || 'Loading walk-in line...'}</div>

  const url = `${window.location.origin}/line/${stylistId}?k=${savedCode}`
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const svg = qr.createSvgTag({ cellSize: 5, margin: 10, scalable: true })

  const print = () => {
    const win = window.open('', '_blank')
    if (!win) return setStatus('Allow pop-ups to print the QR code.')
    win.document.write(`<title>Walk-in line QR code</title><body style="font-family:sans-serif;text-align:center;padding:40px"><h1>Join the walk-in line</h1><div style="width:420px;margin:auto">${svg}</div><p style="font-size:20px">Scan with your phone camera. No app needed.</p></body>`)
    win.document.close()
    win.focus()
    win.print()
  }

  const setDay = (i, day) => setS({ ...s, hours: s.hours.map((d, j) => (j === i ? day : d)) })

  return (
    <div className="space-y-4 rounded-xl border border-line bg-white p-5 text-ink">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-[16px] font-semibold">Walk-in line</h3>
        <Link href="/queue" className="text-[13px] underline">Open line board</Link>
      </div>
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={s.enabled} onChange={e => setS({ ...s, enabled: e.target.checked })} /> Turn on the walk-in line
      </label>
      <label className="flex items-start gap-2 text-[14px]">
        <input type="checkbox" className="mt-1" checked={s.allow_remote} onChange={e => setS({ ...s, allow_remote: e.target.checked })} />
        <span>Let customers join from home. When off, they need the QR code posted in your shop.</span>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {NUMBERS.map(([key, text, min, max]) => (
          <label key={key} className="text-[13px]">{text}
            <input type="number" min={min} max={max} className={`${input} mt-1`} value={s[key]} placeholder={key === 'chairs' ? 'Same as booking limit' : ''} onChange={e => setS({ ...s, [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <p className="text-[13px] font-medium">Line hours (shop time)</p>
        {DAYS.map((name, i) => (
          <div key={name} className="flex items-center gap-2 text-[13px]">
            <label className="flex w-28 shrink-0 items-center gap-1.5">
              <input type="checkbox" checked={!!s.hours[i]} onChange={e => setDay(i, e.target.checked ? { open: '09:00', close: '19:00' } : null)} /> {name}
            </label>
            {s.hours[i] ? (
              <>
                <input type="time" aria-label={`${name} opens`} className={input} value={s.hours[i].open} onChange={e => setDay(i, { ...s.hours[i], open: e.target.value })} />
                <input type="time" aria-label={`${name} closes`} className={input} value={s.hours[i].close} onChange={e => setDay(i, { ...s.hours[i], close: e.target.value })} />
              </>
            ) : <span className="text-mute">Closed</span>}
          </div>
        ))}
      </div>
      <button className="w-full rounded-lg bg-oxblood px-5 py-2.5 text-[14px] font-semibold text-porcelain" onClick={() => save(s, 'Saved.')}>Save walk-in line</button>
      {status && <p className="text-center text-[13px] text-mute">{status}</p>}

      <div className="border-t border-line pt-4 text-center">
        <div className="mx-auto w-44 bg-white" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="mt-1 break-all text-[11.5px] text-mute">{url}</p>
        <div className="mt-3 flex justify-center gap-2">
          <button className={btn} onClick={print}>Print QR code</button>
          <button className={btn} onClick={() => window.confirm('The printed QR code will stop working for joining. Make a new one?') && save({ resetCode: true }, 'New QR code made. Print it again.')}>Make a new code</button>
        </div>
      </div>
    </div>
  )
}

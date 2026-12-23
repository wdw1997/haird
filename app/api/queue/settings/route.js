// Walk-in line settings (login required).
import { randomBytes } from 'crypto'
import { requireOwner } from '@/lib/owner-auth'
import { DEFAULT_SETTINGS } from '@/lib/queue'

export const dynamic = 'force-dynamic'
const fail = (error, status = 400) => Response.json({ error }, { status })
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

async function read(supabaseAdmin, stylistId) {
  const { data, error } = await supabaseAdmin.from('queue_settings').select('*').eq('stylist_id', stylistId).maybeSingle()
  if (error) throw error
  if (data) return { ...data, hours: data.hours || DEFAULT_SETTINGS.hours }
  // First visit: create the row so the shop gets its own QR code.
  const created = await supabaseAdmin.from('queue_settings').upsert({ stylist_id: stylistId }).select('*').single()
  if (created.error) throw created.error
  return { ...created.data, hours: DEFAULT_SETTINGS.hours }
}

export async function GET(req) {
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error
  try {
    return Response.json({ stylistId: stylist.id, settings: await read(supabaseAdmin, stylist.id) })
  } catch (err) {
    console.error('[queue settings GET]', err)
    return fail('Could not load line settings.', 500)
  }
}

export async function PUT(req) {
  const { supabaseAdmin, stylist, error } = await requireOwner(req)
  if (error) return error
  const body = await req.json().catch(() => null)
  if (!body) return fail('Invalid request')

  let patch
  if (body.resetCode) {
    patch = { shop_code: randomBytes(5).toString('hex') }
  } else {
    const int = (value, min, max, label) => {
      const n = Number(value)
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} must be ${min}–${max}.`)
      return n
    }
    try {
      if (!Array.isArray(body.hours) || body.hours.length !== 7) throw new Error('Opening hours are missing.')
      patch = {
        enabled: !!body.enabled,
        allow_remote: !!body.allow_remote,
        chairs: body.chairs === '' || body.chairs == null ? null : int(body.chairs, 1, 20, 'Chairs'),
        max_people: int(body.max_people, 1, 100, 'Line limit'),
        call_timeout_min: int(body.call_timeout_min, 1, 60, 'Late after'),
        stop_before_close_min: int(body.stop_before_close_min, 0, 240, 'Stop before closing'),
        hours: body.hours.map(d => {
          if (!d) return null
          if (!TIME.test(d.open) || !TIME.test(d.close) || d.open >= d.close) throw new Error('Each open day needs an opening time before its closing time.')
          return { open: d.open, close: d.close }
        }),
      }
    } catch (err) {
      return fail(err.message)
    }
  }
  const saved = await supabaseAdmin.from('queue_settings')
    .upsert({ stylist_id: stylist.id, ...patch, updated_at: new Date().toISOString() })
  if (saved.error) {
    console.error('[queue settings PUT]', saved.error)
    return fail('Could not save. Please try again.', 500)
  }
  return Response.json({ stylistId: stylist.id, settings: await read(supabaseAdmin, stylist.id) })
}

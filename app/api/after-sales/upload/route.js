// Customer photo upload for an existing after-sales ticket (public).
// The ticket must already exist and the phone number must match the one on
// the ticket, so nobody can attach files to someone else's ticket.
// Files go into the PRIVATE bucket `after-sales-attachments` under
// {ticketId}/{random}.{ext}; only signed URLs (owner API) can read them back.
// A failed upload never creates a ticket and never deletes an existing one —
// the client retries the same upload against the same ticket.

import crypto from 'crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeUsPhone } from '@/lib/phone'
import {
  isValidUuid,
  normalizeTicketNumber,
  isValidTicketNumber,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  ALLOWED_PHOTO_TYPES,
  sniffImageType,
} from '@/lib/after-sales'

export const dynamic = 'force-dynamic'

const BUCKET = 'after-sales-attachments'
const EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

export async function POST(req) {
  let form
  try {
    form = await req.formData()
  } catch {
    return Response.json({ error: 'Invalid upload request.' }, { status: 400 })
  }

  const ticketId = String(form.get('ticketId') || '')
  const ticketNumber = normalizeTicketNumber(form.get('ticketNumber'))
  const phone = normalizeUsPhone(form.get('phone'))
  const file = form.get('file')

  if (!isValidUuid(ticketId)) return Response.json({ error: 'Invalid ticket.' }, { status: 400 })
  if (!isValidTicketNumber(ticketNumber)) return Response.json({ error: 'Invalid ticket number.' }, { status: 400 })
  if (!phone) return Response.json({ error: 'Please enter a valid US phone number.' }, { status: 400 })
  if (!(file instanceof File)) return Response.json({ error: 'No photo received.' }, { status: 400 })

  const ip = getClientIp(req)
  const byIp = await checkRateLimit({ key: `after-sales:upload:ip:${ip}`, max: 30, windowMs: 60 * 60_000 })
  if (!byIp.allowed) {
    return Response.json(
      { error: 'Too many uploads. Please wait a little while and try again.' },
      { status: 429, headers: { 'Retry-After': String(byIp.retryAfterSec) } }
    )
  }

  if (file.size > MAX_PHOTO_BYTES) {
    return Response.json({ error: 'Each photo must be 5 MB or smaller.' }, { status: 400 })
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const sniffed = sniffImageType(bytes)
  if (!sniffed) {
    return Response.json({ error: 'Only JPG, PNG, WebP or HEIC photos are accepted.' }, { status: 400 })
  }
  const declared = String(file.type || '').toLowerCase()
  if (declared && !ALLOWED_PHOTO_TYPES.includes(declared)) {
    return Response.json({ error: 'Only JPG, PNG, WebP or HEIC photos are accepted.' }, { status: 400 })
  }

  const supabaseAdmin = getSupabaseAdmin()

  // The ticket must belong to this phone number.
  const { data: ticket, error: ticketError } = await supabaseAdmin
    .from('after_sales_tickets')
    .select('id, ticket_number, stylist_id, phone_number, attachments, status')
    .eq('id', ticketId)
    .eq('ticket_number', ticketNumber)
    .eq('phone_number', phone)
    .maybeSingle()

  if (ticketError) {
    console.error('[after-sales upload] ticket lookup failed:', ticketError)
    return Response.json({ error: 'The system is temporarily unavailable. Please try again in a moment.' }, { status: 503 })
  }
  if (!ticket) {
    return Response.json({ error: 'Ticket not found. Please check the ticket number and phone number.' }, { status: 404 })
  }

  const current = Array.isArray(ticket.attachments) ? ticket.attachments : []
  if (current.length >= MAX_PHOTOS) {
    return Response.json({ error: `Up to ${MAX_PHOTOS} photos per request.` }, { status: 400 })
  }

  const ext = EXT[sniffed] || 'jpg'
  const path = `${ticketId}/${crypto.randomUUID()}.${ext}`

  const { error: uploadError } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: sniffed, upsert: false, cacheControl: '3600' })

  if (uploadError) {
    console.error('[after-sales upload] storage upload failed:', uploadError)
    return Response.json({ error: 'The photo could not be saved. Please try again — your request itself is safe.' }, { status: 500 })
  }

  // Write the path back onto the ticket. If this update fails the ticket is
  // untouched and the client simply retries the same upload.
  const next = [...current, path]
  const { error: updateError } = await supabaseAdmin
    .from('after_sales_tickets')
    .update({ attachments: next })
    .eq('id', ticketId)

  if (updateError) {
    console.error('[after-sales upload] attachment write-back failed:', updateError)
    return Response.json({ error: 'The photo was saved but could not be linked. Please retry the photo.' }, { status: 500 })
  }

  return Response.json({ ok: true, path, attachment_count: next.length })
}

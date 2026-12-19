
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isWebChatEnabled } from '@/lib/web-chat'
import { normalizeUsPhone } from '@/lib/phone'
import { zonedTimeToUtcISO, getAvailabilitySlots, isSlotFree, createCalendarEvent } from '@/lib/google-calendar'
import { smsEnabledFor, sendSms } from '@/lib/send-sms'
import { confirmationText } from '@/lib/sms-templates'
import { sendEmail } from '@/lib/resend-client'
import { generateBookingCode, extractBookingCode, withBookingCode } from '@/lib/booking-code'
import { createRequestWithinCapacity } from '@/lib/booking-capacity'
import { evaluateDeposit, publicDeposit, getDepositSettings } from '@/lib/deposit'
import { redactCardNumbers } from '@/lib/redact'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]))
}

export async function GET(req, { params }) {
  const { stylistId } = await params

  if (!UUID_RE.test(String(stylistId))) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  const supabaseAdmin = getSupabaseAdmin()

  const { data: stylist, error: stylistError } = await supabaseAdmin
    .from('stylists')
    .select('*')
    .eq('id', stylistId)
    .maybeSingle()

  // A failed lookup (database or key problem) is NOT the same as "no such salon":
  // answer 503 so the page can ask the visitor to retry, and leave a trace in the logs.
  if (stylistError) {
    console.error('[book GET] stylist lookup failed:', stylistError)
    return Response.json({ error: 'temporarily_unavailable' }, { status: 503 })
  }

  if (!stylist) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: biz, error: bizError } = await supabaseAdmin
    .from('business_settings')
    .select('*')
    .eq('stylist_id', stylistId)
    .maybeSingle()
  if (bizError) console.error('[book GET] business_settings lookup failed:', bizError)

  const url = new URL(req.url)
  const checkDate = String(url.searchParams.get('date') || '').trim()
  const checkDuration = Math.min(Math.max(Number(url.searchParams.get('duration')) || 60, 15), 600)
  const timeZone = biz?.timezone || 'America/New_York'
  const maxConcurrent = Math.max(1, Number(biz?.max_concurrent_bookings) || 1)

  let fullTimes = []
  if (/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
    try {
      const dayStartISO = zonedTimeToUtcISO(checkDate, '00:00', timeZone)
      const dayEndISO = new Date(new Date(dayStartISO).getTime() + 36 * 60 * 60 * 1000).toISOString()

      const { data: reqRows } = await supabaseAdmin
        .from('appointment_requests')
        .select('requested_start, requested_end')
        .eq('stylist_id', stylistId)
        .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
        .lt('requested_start', dayEndISO)
        .gt('requested_end', dayStartISO)

      const dbIntervals = (reqRows || []).map(r => ({
        start: r.requested_start,
        end: r.requested_end,
      }))

      let calIntervals = null
      if (stylist.google_cal_refresh_token_encrypted) {
        calIntervals = await getAvailabilitySlots(stylistId, dayStartISO, dayEndISO, maxConcurrent, timeZone)
      }

      const pad = (n) => String(n).padStart(2, '0')
      for (let mins = 8 * 60; mins <= 20 * 60; mins += 30) {
        const hh = pad(Math.floor(mins / 60))
        const mm = pad(mins % 60)
        const timeStr = `${hh}:${mm}`
        const slotStartISO = zonedTimeToUtcISO(checkDate, timeStr, timeZone)
        const slotEndISO = new Date(new Date(slotStartISO).getTime() + checkDuration * 60000).toISOString()

        const dbFull = !isSlotFree(dbIntervals, slotStartISO, slotEndISO, maxConcurrent)
        const calFull = calIntervals !== null && !isSlotFree(calIntervals, slotStartISO, slotEndISO, maxConcurrent)
        if (dbFull || calFull) {
          fullTimes.push(timeStr)
        }
      }
    } catch (err) {
      console.error('Failed to compute slot availability:', err)
    }
  }

  return Response.json({
    business_name: biz?.business_name || stylist.name || '',
    address: biz?.address || '',
    contact_phone: biz?.contact_phone || '',
    business_hours: biz?.business_hours?.text || '',
    max_concurrent_bookings: maxConcurrent,

    services: Array.isArray(biz?.services)
      ? biz.services.map(s =>
          typeof s === 'string'
            ? {
                name: s,
                price: null,
                duration_min: 60
              }
            : {
                name: s?.name || '',
                price: s?.price ?? null,
                duration_min: Number(s?.duration_min) || 60,
              }
        )
      : [],

    full_times: fullTimes,
    chat_enabled: isWebChatEnabled(stylist),
    can_text: !!smsEnabledFor(stylist),
  })
}

export async function POST(req, { params }) {
  const { stylistId } = await params

  if (!UUID_RE.test(String(stylistId))) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  let body

  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }

  // Card numbers have no place here: anything that looks like one is blanked before saving.
  const name = redactCardNumbers(String(body.name || '').trim().slice(0, 100))
  const service = redactCardNumbers(String(body.service || '').trim().slice(0, 120))
  const message = redactCardNumbers(String(body.message || '').trim().slice(0, 1000))
  const date = String(body.date || '').trim()
  const time = String(body.time || '').trim()
  const duration = Math.min(Math.max(Number(body.duration) || 60, 15), 600)

  const phone = normalizeUsPhone(body.phone)

  if (!phone) {
    return Response.json(
      { error: 'Please enter a valid US phone number.' },
      { status: 400 }
    )
  }

  if (body.agreed !== true) {
    return Response.json(
      { error: 'Please confirm you agree to receive text messages.' },
      { status: 400 }
    )
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return Response.json(
      { error: 'Please choose a preferred date and time.' },
      { status: 400 }
    )
  }

  const supabaseAdmin = getSupabaseAdmin()

  const { data: stylist, error: stylistError } = await supabaseAdmin
    .from('stylists')
    .select('*')
    .eq('id', stylistId)
    .maybeSingle()

  if (stylistError) {
    console.error('[book POST] stylist lookup failed:', stylistError)
    return Response.json({ error: 'The booking system is temporarily unavailable. Please try again in a moment.' }, { status: 503 })
  }

  if (!stylist) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: biz } = await supabaseAdmin
    .from('business_settings')
    .select('*')
    .eq('stylist_id', stylistId)
    .maybeSingle()

  const timeZone = biz?.timezone || 'America/New_York'

  let startISO
  let endISO

  try {
    startISO = zonedTimeToUtcISO(date, time, timeZone)

    endISO = new Date(
      new Date(startISO).getTime() + duration * 60000
    ).toISOString()
  } catch {
    return Response.json(
      { error: 'That date/time looks invalid.' },
      { status: 400 }
    )
  }

  if (new Date(startISO).getTime() < Date.now() - 5 * 60000) {
    return Response.json(
      { error: 'Please choose a time in the future.' },
      { status: 400 }
    )
  }

  // Check Google Calendar availability and salon-wide capacity.
  if (stylist.google_cal_refresh_token_encrypted) {
    const maxConcurrent = Math.max(
      1,
      Number(biz?.max_concurrent_bookings) || 1
    )

    try {
      const busy = await getAvailabilitySlots(
        stylistId,
        startISO,
        endISO,
        maxConcurrent,
        timeZone
      )

      if (busy === null) {
        // getAvailabilitySlots disconnects the calendar when Google says access is gone (revoked,
        // or the calendar permission was never granted). If that just happened, carry on as a
        // request the owner confirms by hand instead of turning the customer away.
        const { data: tokenNow } = await supabaseAdmin
          .from('stylists').select('google_cal_refresh_token_encrypted').eq('id', stylistId).maybeSingle()
        if (tokenNow?.google_cal_refresh_token_encrypted) {
          return Response.json(
            {
              error: 'We could not verify the salon calendar right now. Please try again shortly.'
            },
            { status: 503 }
          )
        }
        stylist.google_cal_refresh_token_encrypted = null
      } else if (!isSlotFree(busy, startISO, endISO, maxConcurrent)) {
        return Response.json(
          {
            error: "This time has reached the salon's simultaneous booking limit. Please choose another time.",
            hasConflict: true
          },
          { status: 409 }
        )
      }
    } catch (calendarError) {
      console.error(
        'Booking form calendar availability check failed:',
        calendarError
      )

      return Response.json(
        {
          error: 'We could not verify the salon calendar right now. Please try again shortly.'
        },
        { status: 503 }
      )
    }
  }

  // Find or create the client.
  let clientId = null

  const { data: existing } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('phone_number', phone)
    .eq('stylist_id', stylistId)
    .maybeSingle()

  if (existing) {
    clientId = existing.id
  } else {
    const { data: created } = await supabaseAdmin
      .from('clients')
      .insert({
        stylist_id: stylistId,
        phone_number: phone,
        name: name || null,
        channel: 'web'
      })
      .select('id')
      .single()

    clientId = created?.id || null
  }

  // Check whether this customer already submitted the same pending request.
  const { data: dup } = await supabaseAdmin
    .from('appointment_requests')
    .select('id, notes, status, deposit_amount_cents, deposit_mode, deposit_consented_at')
    .eq('stylist_id', stylistId)
    .eq('phone_number', phone)
    .eq('requested_start', startISO)
    .in('status', ['pending', 'awaiting_deposit'])
    .maybeSingle()

  let bookingCode = ''
  let autoConfirmed = false
  let depositResponse = null
  const salonNameForDeposit = biz?.business_name || stylist.name || ''

  if (dup) {
    bookingCode = extractBookingCode(dup) || generateBookingCode()
    if (dup.status === 'awaiting_deposit') {
      const depSettings = getDepositSettings(biz)
      depositResponse = publicDeposit({
        requestId: dup.id, bookingCode, salonName: salonNameForDeposit,
        mode: dup.deposit_mode || depSettings.mode, amountCents: dup.deposit_amount_cents,
        percent: depSettings.percent, refundHours: depSettings.refundHours, consentedAt: dup.deposit_consented_at,
      })
    }
  } else {
    bookingCode = generateBookingCode()

    const baseNote = message
      ? `Requested via form: ${date} ${time} (${duration}m). ${message}`
      : `Requested via form: ${date} ${time} (${duration}m)`

    const noteWithCode = withBookingCode(baseNote, bookingCode)

    // In "AI confirms bookings automatically" mode the form behaves like the AI
    // chat: with a connected calendar the booking is confirmed right away.
    // No-show protection: decided by the salon's own rules and our stored history.
    // A protected booking is never auto-confirmed; it waits until the salon confirms.
    const deposit = await evaluateDeposit({
      supabaseAdmin, stylistId, biz, phone, service, startISO, durationMin: duration, timeZone,
    })
    const wantAuto = !deposit.required && biz?.booking_mode === 'ai_auto_confirm' && !!stylist.google_cal_refresh_token_encrypted

    // Enforce booking capacity in the database.
    let reserved = null
    try {
      reserved = await createRequestWithinCapacity(supabaseAdmin, {
        stylist_id: stylistId,
        client_id: clientId,
        phone_number: phone,
        service_type: service || null,
        requested_start: startISO,
        requested_end: endISO,
        notes: noteWithCode,
        status: deposit.required ? 'awaiting_deposit' : (wantAuto ? 'confirmed' : 'pending'),
        source: 'form',
        sms_consent: true,
        deposit_amount_cents: deposit.required ? deposit.amountCents : null,
        deposit_mode: deposit.required ? deposit.mode : null,
        deposit_reason: deposit.required ? deposit.reasonText : null,
      })
    } catch (insertError) {
      if (insertError.code === 'BOOKING_CAPACITY_REACHED') {
        return Response.json(
          {
            error: insertError.message,
            hasConflict: true
          },
          { status: 409 }
        )
      }

      console.error('Booking form insert failed:', insertError)

      return Response.json(
        {
          error: insertError.message || 'Something went wrong. Please try again.'
        },
        { status: 500 }
      )
    }

    if (deposit.required && reserved?.id) {
      depositResponse = publicDeposit({
        requestId: reserved.id, bookingCode, salonName: salonNameForDeposit,
        mode: deposit.mode, amountCents: deposit.amountCents, percent: deposit.percent, refundHours: deposit.refundHours,
      })
    }

    if (wantAuto && reserved?.id) {
      try {
        const event = await createCalendarEvent(stylistId, {
          summary: `Appointment: ${service || 'Service'} - ${name || phone}`,
          description: `Customer phone: ${phone}\nNotes: ${message || ''}`,
          startISO, endISO, timeZone,
        })
        if (event?.id) {
          await supabaseAdmin.from('appointment_requests').update({ google_event_id: event.id }).eq('id', reserved.id)
        }
        autoConfirmed = true
      } catch (calendarError) {
        // Do not lose the customer: fall back to a normal pending request for the owner to confirm.
        console.error('Auto-confirm (form): calendar event failed, keeping the request pending:', calendarError)
        await supabaseAdmin.from('appointment_requests').update({ status: 'pending' }).eq('id', reserved.id)
      }
      if (autoConfirmed) {
        try {
          const smsResult = await sendSms({
            supabaseAdmin, stylist, to: phone, clientId,
            body: confirmationText({ name, startISO, timeZone }),
          })
          if (!smsResult?.sent) console.error('[auto-confirm form] confirmation SMS not sent:', smsResult?.reason, phone)
        } catch (smsError) {
          console.error('Auto-confirm (form) SMS failed:', smsError)
        }
      }
    }

    // Notify the salon owner by email.
    if (stylist.email) {
      try {
        await sendEmail({
          to: stylist.email,
          subject: autoConfirmed ? `New booking confirmed: ${name || phone}` : depositResponse ? `New booking request (${depositResponse.mode === 'card_on_file' ? 'card on file' : 'deposit'} needed): ${name || phone}` : `New booking request from ${name || phone}`,
          html: `<p>${autoConfirmed ? 'A booking from your booking page was confirmed automatically and added to your calendar.' : depositResponse ? 'You have a new request from your booking page. It is on hold until the client completes the protection step you set up. Confirm it in your dashboard once you have seen the deposit or the saved card in your own payment system.' : 'You have a new request from your booking page.'}</p>
            <p><strong>Name:</strong> ${escapeHtml(name || 'Not provided')}<br/>
            <strong>Phone:</strong> ${escapeHtml(phone)}<br/>
            <strong>Service:</strong> ${escapeHtml(service || 'Not specified')} (${escapeHtml(duration)} min)<br/>
            <strong>Booking code:</strong> ${escapeHtml(bookingCode)}<br/>
            <strong>Requested time:</strong> ${escapeHtml(date)} ${escapeHtml(time)} (${escapeHtml(timeZone)})<br/>
            <strong>Note:</strong> ${escapeHtml(message || '—')}</p>
            <p><a href="${process.env.NEXT_PUBLIC_APP_URL}/settings">${autoConfirmed ? 'View it in your dashboard' : 'Review and confirm in your dashboard'}</a></p>`,
        })
      } catch (err) {
        console.error('Owner notification email failed:', err)
      }
    }
  }

  return Response.json({
    ok: true,
    bookingCode,
    confirmed: autoConfirmed,
    deposit: depositResponse,
  })
}

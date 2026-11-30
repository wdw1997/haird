import twilio from 'twilio'

// Outbound transactional SMS (appointment confirmations), sent from the
// platform's registered US toll-free number through Alibaba Cloud International
// SMS (SendMessageToGlobe). Twilio stays available as a fallback: set
// SMS_PROVIDER=twilio to send from the stylist's own Twilio number again.
//
// Never throws: callers (e.g. the confirm route) must not fail a booking
// just because a text couldn't be delivered. Returns { sent, reason?, messageId? }.
// reasons: invalid_number | not_configured | no_sender_number | opted_out | send_failed
//
// Opt-outs: customers reply STOP/HELP to the toll-free number and the number
// supplier handles both (Alibaba confirmed we neither receive nor manage them).
// The opted_out_numbers check below is kept as a cheap extra safeguard.

export function isE164(phone) {
  return /^\+[1-9]\d{9,14}$/.test(phone || '')
}

function provider() {
  return (process.env.SMS_PROVIDER || 'alibaba').toLowerCase()
}

function alibabaConfig() {
  const accessKeyId = process.env.ALIBABA_ACCESS_KEY_ID
  const accessKeySecret = process.env.ALIBABA_ACCESS_KEY_SECRET
  const from = process.env.ALIBABA_SMS_FROM
  if (!accessKeyId || !accessKeySecret || !from) return null
  return {
    accessKeyId,
    accessKeySecret,
    from,
    // Fixed by Alibaba for this product; overridable only so it can be tested locally.
    endpoint: process.env.ALIBABA_SMS_ENDPOINT || 'https://dysmsapi.ap-southeast-1.aliyuncs.com',
  }
}

// Can this salon's customers be texted right now? Used to word the booking
// page and the AI's replies ("we'll text you" vs "we'll contact you").
export function smsEnabledFor(stylist) {
  if (provider() === 'twilio') return !!stylist?.twilio_number
  return !!alibabaConfig()
}

async function sendViaAlibaba({ to, body }) {
  const cfg = alibabaConfig()
  if (!cfg) return { ok: false, reason: 'not_configured' }
  // The registration covers the US / Canada only.
  if (!to.startsWith('+1')) return { ok: false, reason: 'invalid_number' }

  try {
    const mod = await import('@alicloud/pop-core')
    const Core = mod.default || mod
    const client = new Core({
      accessKeyId: cfg.accessKeyId,
      accessKeySecret: cfg.accessKeySecret,
      endpoint: cfg.endpoint,
      apiVersion: '2018-05-01',
    })
    const result = await client.request('SendMessageToGlobe', {
      To: to.replace(/[^\d]/g, ''),   // country code + number, no "+"
      From: cfg.from,                 // the registered toll-free number
      Message: body,
      Type: 'NOTIFY',                 // the registered use case
    }, { method: 'POST', formatParams: false, timeout: 10000 })

    // "OK" means Alibaba accepted the request — not that the phone got it.
    if (result?.ResponseCode !== 'OK') {
      console.error('Alibaba SMS rejected:', result?.ResponseCode, result?.ResponseDescription, result?.RequestId)
      return { ok: false, reason: 'send_failed' }
    }
    return { ok: true, messageId: result.MessageId }
  } catch (err) {
    console.error('Alibaba SMS call failed:', err?.code || '', err?.message || err)
    return { ok: false, reason: 'send_failed' }
  }
}

async function sendViaTwilio({ stylist, to, body }) {
  if (!stylist?.twilio_number) return { ok: false, reason: 'no_sender_number' }
  try {
    const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
    await client.messages.create({ from: stylist.twilio_number, to, body })
    return { ok: true }
  } catch (err) {
    console.error('Failed to send SMS via Twilio:', err?.message || err)
    return { ok: false, reason: 'send_failed' }
  }
}

export async function sendSms({ supabaseAdmin, stylist, to, body, clientId = null }) {
  if (!isE164(to)) return { sent: false, reason: 'invalid_number' }

  const { data: optedOut } = await supabaseAdmin
    .from('opted_out_numbers').select('phone_number').eq('phone_number', to).maybeSingle()
  if (optedOut) return { sent: false, reason: 'opted_out' }

  const result = provider() === 'twilio'
    ? await sendViaTwilio({ stylist, to, body })
    : await sendViaAlibaba({ to, body })
  if (!result.ok) return { sent: false, reason: result.reason }

  // Keep the conversation log complete (best-effort).
  await supabaseAdmin.from('messages').insert({
    stylist_id: stylist.id, client_id: clientId, phone_number: to,
    direction: 'outbound', body, channel: 'sms',
  })
  return { sent: true, messageId: result.messageId }
}

// Outbound transactional SMS (appointment confirmations), sent from the
// platform's registered US toll-free number through Alibaba Cloud International
// SMS (SendMessageToGlobe).
//
// Never throws: callers (e.g. the confirm route) must not fail a booking
// just because a text couldn't be delivered. Returns { sent, reason?, messageId? }.
// reasons: invalid_number | not_configured | opted_out | send_failed
//
// Opt-outs: customers reply STOP/HELP to the toll-free number and the number
// supplier handles both (Alibaba confirmed we neither receive nor manage them).
// The opted_out_numbers check below is kept as a cheap extra safeguard.

import { consumeQuota, refundQuota } from './quota'

export function isE164(phone) {
  return /^\+[1-9]\d{9,14}$/.test(phone || '')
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

// Can customers be texted right now (is the SMS provider configured)? Used to
// word the booking page and the AI's replies ("we'll text you" vs "we'll
// contact you"). The stylist argument is unused now that every salon shares
// the platform number; it's kept so callers don't change.
export function smsEnabledFor(_stylist) {
  return !!alibabaConfig()
}

export async function sendSms({ supabaseAdmin, stylist, to, body, clientId = null }) {
  if (!isE164(to)) return { sent: false, reason: 'invalid_number' }
  // The registration covers the US / Canada only.
  if (!to.startsWith('+1')) return { sent: false, reason: 'invalid_number' }

  const cfg = alibabaConfig()
  if (!cfg) return { sent: false, reason: 'not_configured' }

  const { data: optedOut } = await supabaseAdmin
    .from('opted_out_numbers').select('phone_number').eq('phone_number', to).maybeSingle()
  if (optedOut) return { sent: false, reason: 'opted_out' }

  // Only texts that can really go out use up the allowance: it is taken here,
  // after the checks above and before the provider call, and given back if the
  // provider then fails.
  const spent = await consumeQuota(supabaseAdmin, stylist, 'confirm_sms')
  if (!spent.ok) return { sent: false, reason: 'quota_exceeded' }

  let messageId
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
      await refundQuota(supabaseAdmin, stylist, 'confirm_sms')
      return { sent: false, reason: 'send_failed' }
    }
    messageId = result.MessageId
  } catch (err) {
    console.error('Alibaba SMS call failed:', err?.code || '', err?.message || err)
    await refundQuota(supabaseAdmin, stylist, 'confirm_sms')
    return { sent: false, reason: 'send_failed' }
  }

  // Keep the conversation log complete (best-effort).
  await supabaseAdmin.from('messages').insert({
    stylist_id: stylist.id, client_id: clientId, phone_number: to,
    direction: 'outbound', body, channel: 'sms',
  })
  return { sent: true, messageId }
}

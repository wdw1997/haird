// Text of the SMS messages we send. The carrier registration approved ONE sample
// for appointment confirmations, and anything we send has to match it:
//
//   [Veloceia] Hi Jane, your styling appointment is confirmed for Oct 20 at 2:00 PM. Reply HELP for help, STOP to opt out.
//
// Only the name, date and time may vary. A new kind of message (reminders,
// reschedules, declines...) needs its own sample approved first.

// "Oct 20 at 2:00 PM", in the salon's time zone. Built from parts on purpose:
// newer Node versions put a narrow no-break space before AM/PM in the
// one-string format, which would no longer match the approved wording.
export function formatApptWhen(iso, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(new Date(iso))
  const get = (type) => parts.find(p => p.type === type)?.value || ''
  return `${get('month')} ${get('day')} at ${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`
}

// First name only, letters / apostrophes / hyphens, so odd input can't change the message.
export function firstNameForSms(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || ''
  const cleaned = first.replace(/[^\p{L}'-]/gu, '').slice(0, 20)
  return cleaned || 'there'
}

export function confirmationText({ name, startISO, timeZone }) {
  return `[Veloceia] Hi ${firstNameForSms(name)}, your styling appointment is confirmed for ${formatApptWhen(startISO, timeZone)}. Reply HELP for help, STOP to opt out.`
}

// Appointment decline sample approved by the SMS provider:
// [Veloceia] Hi Jane, your styling appointment request on Oct 20 at 2:00 PM has been declined. Reply HELP for help, STOP to opt out.
export function declineText({ name, startISO, timeZone }) {
  return `[Veloceia] Hi ${firstNameForSms(name)}, your styling appointment request on ${formatApptWhen(startISO, timeZone)} has been declined. Reply HELP for help, STOP to opt out.`
}

// Owner cancelled a booking that was already confirmed.
// NOTE: this wording is NOT one of the samples approved by the SMS provider yet.
// Submit it for approval first:
// [Veloceia] Hi Jane, your styling appointment on Oct 20 at 2:00 PM has been cancelled. Reply HELP for help, STOP to opt out.
export function cancellationText({ name, startISO, timeZone }) {
  return `[Veloceia] Hi ${firstNameForSms(name)}, your styling appointment on ${formatApptWhen(startISO, timeZone)} has been cancelled. Reply HELP for help, STOP to opt out.`
}

// Until the cancellation sample is approved (set CANCEL_SMS_APPROVED=true on Vercel
// afterwards), fall back to the already approved decline wording so nothing
// unregistered goes out on the registered number.
export function ownerCancelText(args) {
  return process.env.CANCEL_SMS_APPROVED === 'true' ? cancellationText(args) : declineText(args)
}

// Server-side validation for the salon profile (onboarding wizard, and reusable by Settings).
// Never trust the browser: call validateProfile() in the API route and save result.value.
//
// Input keys match the wizard form: business_name, contact_phone, address, timezone,
// business_hours_text, services: [{ name, price, duration_min }].
// Returns { ok, errors: { field: message }, value } — `value` is ready to save into
// business_settings (business_hours is { text }, services use duration_min).
import { normalizeUsPhone } from './phone'

export const MAX_SERVICES = 12
const CONTROL = /[\u0000-\u001F\u007F]/g
const UNSAFE_TEXT = /<|>|https?:\/\/|www\./i

const oneLine = (s, max) => String(s ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const multiLine = (s, max) => String(s ?? '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
  .split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, max)

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

// "+14155552671" -> "(415) 555-2671"
export function formatUsPhone(e164) {
  const d = String(e164 || '').replace(/\D/g, '').slice(-10)
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : ''
}

export function validateProfile(input = {}) {
  const errors = {}
  const value = {}

  const name = oneLine(input.business_name, 80)
  if (name.length < 2) errors.business_name = 'Please enter your business name (at least 2 characters).'
  else if (UNSAFE_TEXT.test(name)) errors.business_name = 'The business name cannot contain links or HTML.'
  else value.business_name = name

  const rawPhone = String(input.contact_phone ?? '').trim()
  if (!rawPhone) errors.contact_phone = 'Please enter a phone number customers can call.'
  else {
    const e164 = normalizeUsPhone(rawPhone)
    if (!e164) errors.contact_phone = 'Please enter a valid US phone number, e.g. (415) 555-2671.'
    else value.contact_phone = formatUsPhone(e164)
  }

  const address = oneLine(input.address, 200)
  if (address && UNSAFE_TEXT.test(address)) errors.address = 'The address cannot contain links or HTML.'
  else value.address = address

  const tz = String(input.timezone || '').trim()
  if (!isValidTimeZone(tz)) errors.timezone = 'Please choose a valid time zone.'
  else value.timezone = tz

  const hours = multiLine(input.business_hours_text, 300)
  if (hours && UNSAFE_TEXT.test(hours)) errors.business_hours_text = 'Opening hours cannot contain links or HTML.'
  else value.business_hours = { text: hours }

  // Services: skip fully blank rows; everything else needs a name, a price and a duration.
  const rows = (Array.isArray(input.services) ? input.services : [])
    .filter(s => s && (String(s.name ?? '').trim() || String(s.price ?? '').trim()))
  const seen = new Set()
  const services = []
  let serviceError = ''
  for (const s of rows) {
    const sName = oneLine(s.name, 60)
    if (!sName) { serviceError ||= 'Every service needs a name.'; continue }
    if (UNSAFE_TEXT.test(sName)) { serviceError ||= `"${sName}": names cannot contain links or HTML.`; continue }
    if (seen.has(sName.toLowerCase())) { serviceError ||= `"${sName}" is listed twice.`; continue }
    seen.add(sName.toLowerCase())
    const price = Number(String(s.price ?? '').trim() === '' ? NaN : s.price)
    if (!Number.isFinite(price) || price < 0 || price > 100000) { serviceError ||= `Add a valid price for "${sName}".`; continue }
    const dur = Number(String(s.duration_min ?? '').trim() === '' ? NaN : s.duration_min)
    if (!Number.isInteger(dur) || dur < 5 || dur > 600) { serviceError ||= `"${sName}": minutes must be a whole number from 5 to 600.`; continue }
    services.push({ name: sName, price: Math.round(price * 100) / 100, duration_min: dur })
  }
  if (serviceError) errors.services = serviceError
  else if (services.length === 0) errors.services = 'Add at least one service so your AI knows what you offer.'
  else if (services.length > MAX_SERVICES) errors.services = `Please keep it to ${MAX_SERVICES} services or fewer.`
  else value.services = services

  return { ok: Object.keys(errors).length === 0, errors, value }
}

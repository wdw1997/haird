// Server-side validation for the onboarding / settings profile.
// Never trust the browser: call validateProfile() in the API route and save result.value.
// Returns { ok, errors: { field: message }, value: cleanedValues }.
import { normalizeUsPhone } from './phone'

const MAX_SERVICES = 12
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g

function clean(s, max) {
  return String(s ?? '').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

export function validateProfile(input = {}) {
  const errors = {}
  const value = {}

  const businessName = clean(input.businessName, 80)
  if (businessName.length < 2) errors.businessName = 'Please enter your business name (at least 2 characters).'
  else if (/<|>|https?:\/\//i.test(businessName)) errors.businessName = 'Business name cannot contain links or HTML.'
  else value.businessName = businessName

  if (input.contactPhone !== undefined && String(input.contactPhone).trim() !== '') {
    const p = normalizeUsPhone(input.contactPhone)
    if (!p) errors.contactPhone = 'Please enter a valid US phone number.'
    else value.contactPhone = p
  } else {
    errors.contactPhone = 'Please enter a phone number customers can call.'
  }

  const address = clean(input.address, 200)
  if (address) value.address = address

  const tz = String(input.timezone || '').trim()
  if (!isValidTimeZone(tz)) errors.timezone = 'Please choose a valid time zone.'
  else value.timezone = tz

  // Services: [{ name, durationMin?, price? }] — step 2 of the wizard uses these names.
  const rawServices = Array.isArray(input.services) ? input.services : []
  const seen = new Set()
  const services = []
  for (const s of rawServices) {
    const name = clean(typeof s === 'string' ? s : s?.name, 60)
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const item = { name }
    if (s && typeof s === 'object') {
      if (s.durationMin !== undefined && s.durationMin !== '') {
        const d = Number(s.durationMin)
        if (!Number.isInteger(d) || d < 5 || d > 600) { errors.services = `"${name}": duration must be 5–600 minutes.`; continue }
        item.durationMin = d
      }
      if (s.price !== undefined && s.price !== '') {
        const pr = Number(s.price)
        if (!Number.isFinite(pr) || pr < 0 || pr > 100000) { errors.services = `"${name}": price looks invalid.`; continue }
        item.price = Math.round(pr * 100) / 100
      }
    }
    services.push(item)
  }
  if (services.length === 0) errors.services = errors.services || 'Please add at least one service.'
  else if (services.length > MAX_SERVICES) errors.services = `Please keep it to ${MAX_SERVICES} services or fewer.`
  else value.services = services

  return { ok: Object.keys(errors).length === 0, errors, value }
}

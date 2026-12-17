/** Shared booking-capacity helpers. New requests are inserted through the
 * PostgreSQL RPC so simultaneous web/AI submissions serialize per salon. */
export async function createRequestWithinCapacity(supabaseAdmin, payload) {
  const { data, error } = await supabaseAdmin.rpc('create_appointment_request_with_capacity', {
    p_stylist_id: payload.stylist_id,
    p_payload: payload,
  })
  if (error) {
    console.error('Capacity reservation RPC failed:', error)
    throw new Error('Booking capacity could not be verified. Please try again in a moment.')
  }
  const result = Array.isArray(data) ? data[0] : data
  if (!result?.ok) {
    const message = result?.reason === 'service_capacity'
      ? `This service has reached its simultaneous booking limit of ${result.limit}. Please choose another time.`
      : result?.reason === 'total_capacity'
        ? `The salon has reached its total simultaneous booking limit of ${result.limit}. Please choose another time.`
        : 'This appointment time could not be reserved. Please choose another time.'
    const err = new Error(message)
    err.code = 'BOOKING_CAPACITY_REACHED'
    err.capacity = result
    throw err
  }
  return result
}

export async function checkBookingCapacity({ supabaseAdmin, stylistId, service, startISO, endISO, excludeRequestId = null }) {
  const { data: biz, error: bizError } = await supabaseAdmin
    .from('business_settings').select('max_concurrent_bookings, services').eq('stylist_id', stylistId).maybeSingle()
  if (bizError) throw bizError
  const totalLimit = Math.max(1, Number(biz?.max_concurrent_bookings) || 1)
  const { data: rows, error } = await supabaseAdmin
    .from('appointment_requests')
    .select('id, service_type, requested_start, requested_end')
    .eq('stylist_id', stylistId)
    .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
    .lt('requested_start', endISO)
    .gt('requested_end', startISO)
  if (error) throw error
  const active = (rows || []).filter(row => row.id !== excludeRequestId)
  if (active.length >= totalLimit) {
    return { ok: false, reason: 'total_capacity', current: active.length, limit: totalLimit }
  }

  const requestedNames = (Array.isArray(biz?.services) ? biz.services : [])
    .filter(s => s && typeof s === 'object' && s.name && Number(s.max_concurrent) > 0)
    .filter(s => String(service || '').toLowerCase().includes(String(s.name).toLowerCase()))
  for (const configured of requestedNames) {
    const limit = Math.max(1, Number(configured.max_concurrent) || totalLimit)
    const current = active.filter(row => String(row.service_type || '').toLowerCase().includes(String(configured.name).toLowerCase())).length
    if (current >= limit) return { ok: false, reason: 'service_capacity', service: configured.name, current, limit }
  }
  return { ok: true, current: active.length, limit: totalLimit }
}

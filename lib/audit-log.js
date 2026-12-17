import { getClientIp } from '@/lib/rate-limit'

// Evidence trail for deposits / card-on-file. Rows are only ever inserted. IP address and
// browser are kept only for the retention period (expires_at) and are blanked afterwards;
// they appear nowhere in the UI except the evidence export the salon downloads.
export async function writeAudit(supabaseAdmin, req, { stylistId, requestId = null, eventType, actor, phone = null, details = {} }) {
  const userAgent = String(req.headers.get('user-agent') || '').slice(0, 300) || null
  const { error } = await supabaseAdmin.from('deposit_audit_log').insert({
    stylist_id: stylistId,
    request_id: requestId,
    event_type: eventType,
    actor,
    phone_number: phone,
    details,
    ip_address: getClientIp(req),
    user_agent: userAgent,
  })
  if (error) throw new Error(`Audit log write failed: ${error.message}`)
}

// Opportunistic clean-up: whenever evidence is written, blank the IP / browser of rows
// whose retention period is over. (A scheduled job can do the same later.)
export async function purgeExpiredAuditIps(supabaseAdmin) {
  try {
    await supabaseAdmin
      .from('deposit_audit_log')
      .update({ ip_address: null, user_agent: null })
      .lt('expires_at', new Date().toISOString())
      .or('ip_address.not.is.null,user_agent.not.is.null')
  } catch (err) {
    console.error('Audit IP purge failed:', err)
  }
}

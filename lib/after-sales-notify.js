// Email notification helper for the after-sales system.
// Reuses the project's existing sendEmail() (lib/resend-client.js) — no new
// SDK is installed. Never throws: a failed email must never block ticket
// creation or a status update. Every attempt is recorded in
// after_sales_notifications so the owner can see failures and retry.

import { sendEmail } from './resend-client'

// Returns { sent, reason }. kind: 'new_ticket' | 'status_update' | 'resend'.
export async function sendTicketEmail({ supabaseAdmin, ticket, to, kind, subject, html }) {
  const recipient = to ? String(to).trim() : ''
  if (!recipient) {
    // The requirement is explicit: no email on file -> do not guess one.
    return { sent: false, reason: 'no_recipient' }
  }

  const result = await sendEmail({ to: recipient, subject, html }).catch((err) => ({
    error: err?.message || String(err),
  }))
  const ok = result?.success === true

  const { error: recordError } = await supabaseAdmin.from('after_sales_notifications').insert({
    ticket_id: ticket.id,
    stylist_id: ticket.stylist_id,
    kind,
    channel: 'email',
    recipient,
    subject,
    status: ok ? 'sent' : 'failed',
    error: ok ? null : String(result?.error || 'unknown error').slice(0, 500),
    attempts: 1,
    sent_at: ok ? new Date().toISOString() : null,
  })
  if (recordError) console.error('[after-sales] notification record failed:', recordError)

  return ok ? { sent: true, reason: null } : { sent: false, reason: result?.error || 'send_failed' }
}

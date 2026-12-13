import crypto from 'crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

// Plan limits and the top-up pack contents live in the database (quota_plans),
// and every change below is one atomic database function — see
// migrations/module3_quota.sql. Edit the numbers there, not here.
const PAID_PLANS = ['pro', 'team']

function verifySignature(rawBody, signature, secret) {
  if (!signature || !secret) return false
  const computed = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(computed)
  const b = Buffer.from(signature)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

// Calls a database function and throws on ANY failure, so the webhook answers
// 500 instead of 200. Answering 200 tells Creem "done" even though the
// customer paid and nothing was applied; a 500 keeps the delivery visible as
// failed (and retried) so the payment can be fixed.
async function rpc(supabaseAdmin, fn, args) {
  const { data, error } = await supabaseAdmin.rpc(fn, args)
  if (error) throw new Error(`${fn} failed: ${error.message}`)
  // The functions return false when the stylist does not exist or the plan is not configured.
  if (data === false) throw new Error(`${fn} returned false (stylist not found or plan not configured): ${JSON.stringify(args)}`)
  return data
}

export async function POST(req) {
  const supabaseAdmin = getSupabaseAdmin()

  const rawBody = await req.text()
  const signature = req.headers.get('creem-signature')

  if (!verifySignature(rawBody, signature, process.env.CREEM_WEBHOOK_SECRET)) {
    console.error('Creem webhook signature verification failed')
    return new Response('Invalid signature', { status: 401 })
  }

  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch (err) {
    return new Response('Invalid JSON', { status: 400 })
  }

  const eventId = payload.id
  const eventType = payload.eventType

  if (!eventId || !eventType) {
    return new Response('Missing event id/type', { status: 400 })
  }

  // Claim the event FIRST. If Creem delivers the same event twice at the same
  // moment, only one request gets past this line, so a top-up pack can never be
  // credited twice. (A plain "look it up, then insert later" check has a gap.)
  const { error: claimError } = await supabaseAdmin
    .from('creem_webhook_events').insert({ id: eventId, event_type: eventType })
  if (claimError) {
    if (claimError.code === '23505') return new Response('Already processed', { status: 200 })
    console.error('Could not record webhook event:', claimError)
    return new Response('Internal error', { status: 500 })
  }

  try {
    const metadata = payload.object?.metadata || {}
    const stylistId = metadata.stylist_id

    switch (eventType) {
      case 'checkout.completed': {
        if (!stylistId) throw new Error(`checkout.completed without stylist_id: ${JSON.stringify(metadata)}`)

        if (metadata.type === 'addon') {
          // One-time top-up pack: only adds bonus allowance, the plan itself is unchanged.
          await rpc(supabaseAdmin, 'add_topup', { p_stylist: stylistId })
          break
        }

        // Otherwise a subscription plan is being activated for the first time.
        if (!PAID_PLANS.includes(metadata.plan)) throw new Error(`checkout.completed without a valid plan: ${JSON.stringify(metadata)}`)
        await rpc(supabaseAdmin, 'apply_plan', { p_stylist: stylistId, p_plan: metadata.plan })
        break
      }

      // Each successful renewal: new plan limits, usage back to zero, last cycle's pack cleared.
      case 'subscription.paid': {
        if (!stylistId || !PAID_PLANS.includes(metadata.plan)) throw new Error(`subscription.paid without stylist_id/valid plan: ${JSON.stringify(metadata)}`)
        await rpc(supabaseAdmin, 'apply_plan', { p_stylist: stylistId, p_plan: metadata.plan })
        break
      }

      case 'subscription.canceled':
      case 'subscription.expired': {
        if (!stylistId) throw new Error(`${eventType} without stylist_id, cannot downgrade: ${JSON.stringify(metadata)}`)
        await rpc(supabaseAdmin, 'downgrade_to_free', { p_stylist: stylistId })
        break
      }

      case 'subscription.past_due': {
        console.warn('Subscription renewal failed, waiting for Creem to auto-retry:', payload.object?.id)
        break
      }

      default:
        break
    }

    return new Response('OK', { status: 200 })
  } catch (err) {
    console.error(`[creem-webhook] FAILED ${eventType} ${eventId} — payment may not have been applied:`, err)
    // Release the claim so Creem's retry is processed instead of skipped.
    const { error: releaseError } = await supabaseAdmin.from('creem_webhook_events').delete().eq('id', eventId)
    if (releaseError) {
      // The retry will now be answered "Already processed" and skipped, so this one needs a manual fix.
      console.error(`[creem-webhook] CRITICAL: could not release claim for ${eventId}; apply this event manually:`, releaseError)
    }
    return new Response('Internal error', { status: 500 })
  }
}

// Who is the Google account that just authorized the calendar?
// Returns { sub, email } from a VERIFIED id_token (signature and audience are
// checked by Google's library), or null when it can't be established.
// `sub` is Google's permanent account id — it never changes even if the email does,
// so it is what we use to make sure one Google account can unlock only once.
export async function getGoogleIdentity(oauth2Client, tokens) {
  const idToken = tokens?.id_token
  if (!idToken) return null
  try {
    const ticket = await oauth2Client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID })
    const p = ticket.getPayload()
    if (!p?.sub) return null
    return { sub: String(p.sub), email: p.email && p.email_verified !== false ? String(p.email).toLowerCase() : null }
  } catch (err) {
    console.error('Google id_token verification failed:', err?.message || err)
    return null
  }
}

// Try to unlock the extra allowance for this salon. Never throws and never
// blocks the calendar connection: the result is only a reason code for the UI.
// reason: ok | already_unlocked | google_already_used | trial_expired | paid_plan | profile_incomplete | no_identity | error
export async function tryUnlockWithGoogle(supabaseAdmin, stylistId, identity) {
  if (!identity) return 'no_identity'
  try {
    // The bonus is for salons that finished setting up: a name and at least one service.
    // Checked BEFORE the Google account is claimed, so a salon that isn't ready yet doesn't
    // use up its one-time bonus.
    const { data: biz } = await supabaseAdmin
      .from('business_settings').select('business_name, services').eq('stylist_id', stylistId).maybeSingle()
    const complete = !!String(biz?.business_name || '').trim() && Array.isArray(biz?.services) && biz.services.length > 0
    if (!complete) return 'profile_incomplete'

    const { data, error } = await supabaseAdmin.rpc('unlock_with_google', {
      p_stylist: stylistId, p_google_sub: identity.sub, p_email: identity.email,
    })
    const row = Array.isArray(data) ? data[0] : data
    if (error || !row) {
      console.error('unlock_with_google failed:', error?.message || 'no result')
      return 'error'
    }
    return row.reason
  } catch (err) {
    console.error('unlock_with_google threw:', err)
    return 'error'
  }
}

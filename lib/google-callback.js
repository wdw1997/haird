import { google } from 'googleapis'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { consumeOauthState } from '@/lib/oauth-state'
import { getGoogleIdentity, tryUnlockWithGoogle } from '@/lib/google-identity'

// Google's consent screen lets people untick individual calendar permissions, so a
// "successful" sign-in may NOT include calendar access. Both of these are required.
const REQUIRED_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
]

// The permissions Google actually granted, or null when that can't be established.
async function getGrantedScopes(oauth2Client, tokens) {
  if (typeof tokens?.scope === 'string' && tokens.scope.trim()) return tokens.scope.trim().split(/\s+/)
  try {
    const info = await oauth2Client.getTokenInfo(tokens.access_token)
    return Array.isArray(info?.scopes) ? info.scopes : null
  } catch (err) {
    console.error('Could not read granted Google scopes:', err?.message || err)
    return null
  }
}

// Shared by /api/google/callback and the legacy /api/callback, so whichever URL
// is registered as GOOGLE_REDIRECT_URI behaves the same way.
export async function handleGoogleCallback(req) {
  const supabaseAdmin = getSupabaseAdmin()
  const { searchParams } = new URL(req.url)
  const code = searchParams.get('code')
  const rawState = searchParams.get('state')
  const errorParam = searchParams.get('error')
  const redirectBase = process.env.NEXT_PUBLIC_APP_URL || 'https://www.veloceia.com'

  if (errorParam) {
    return Response.redirect(redirectBase + '/?calendar=cancelled')
  }
  if (!rawState || !code) {
    return new Response('Missing authorization parameters — please restart authorization from the settings page', { status: 400 })
  }

  // `state` is the one-time token issued by /api/google/auth, bound to the
  // logged-in stylist. It is NOT the stylist id (ids are public).
  const stylistId = await consumeOauthState(supabaseAdmin, rawState, 'google')
  if (!stylistId) {
    return new Response('Authorization expired or invalid — please restart authorization from the settings page', { status: 400 })
  }

  const { data: stylist } = await supabaseAdmin.from('stylists').select('id').eq('id', stylistId).maybeSingle()
  if (!stylist) {
    return new Response('Matching account not found', { status: 404 })
  }

  try {
    const oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    )
    const tokenResult = await oauth2Client.getToken(code)
    const refreshToken = tokenResult.tokens.refresh_token

    // Nothing is saved, and no bonus is given, unless the calendar permissions were really granted.
    const granted = await getGrantedScopes(oauth2Client, tokenResult.tokens)
    if (!granted) return Response.redirect(redirectBase + '/?calendar=error')
    if (REQUIRED_CALENDAR_SCOPES.some((s) => !granted.includes(s))) {
      console.warn('Google connect without full calendar permission, stylist:', stylistId, 'granted:', granted.join(' '))
      return Response.redirect(redirectBase + '/?calendar=missing_permission')
    }

    if (!refreshToken) {
      console.error('Google did not return a refresh_token, stylist:', stylistId)
      return Response.redirect(redirectBase + '/?calendar=no_refresh_token')
    }

    const rpcResult = await supabaseAdmin.rpc('encrypt_and_store_token', {
      p_stylist_id: stylist.id,
      p_token: refreshToken,
      p_key: process.env.TOKEN_ENCRYPTION_KEY,
    })
    if (rpcResult.error) {
      console.error('Failed to store token:', rpcResult.error)
      return Response.redirect(redirectBase + '/?calendar=save_failed')
    }

    // The calendar is connected. Now, separately, try the one-time bonus: which
    // Google account just authorized? A failure here never undoes the connection.
    const identity = await getGoogleIdentity(oauth2Client, tokenResult.tokens)
    const unlock = await tryUnlockWithGoogle(supabaseAdmin, stylist.id, identity)

    return Response.redirect(redirectBase + '/?calendar=connected&unlock=' + encodeURIComponent(unlock))
  } catch (err) {
    console.error('Google OAuth callback failed:', err)
    return Response.redirect(redirectBase + '/?calendar=error')
  }
}

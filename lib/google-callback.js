import { google } from 'googleapis'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { consumeOauthState } from '@/lib/oauth-state'
import { getGoogleIdentity, tryUnlockWithGoogle } from '@/lib/google-identity'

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

    // Google can return a token even when the user grants only part of the
    // requested Calendar access. Do not treat that as a connected calendar:
    // this app needs both event read/write and free/busy access.
    const requiredScopes = [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.freebusy',
    ]
    const grantedScopes = new Set(String(tokenResult.tokens.scope || '').split(/\s+/).filter(Boolean))
    const missingScopes = requiredScopes.filter(scope => !grantedScopes.has(scope))
    if (missingScopes.length) {
      console.warn('Google Calendar authorization missing required scopes:', missingScopes, 'stylist:', stylistId)
      return Response.redirect(redirectBase + '/?calendar=missing_scopes')
    }

    const refreshToken = tokenResult.tokens.refresh_token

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

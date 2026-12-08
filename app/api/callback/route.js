import { handleGoogleCallback } from '@/lib/google-callback'

export const dynamic = 'force-dynamic'

export async function GET(req) {
  return handleGoogleCallback(req)
}

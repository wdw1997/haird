// Removed together with the per-salon phone-number pool (see lib/provision-number.js).
// This file can be deleted.
export const dynamic = 'force-dynamic'

const gone = () => new Response('Gone', { status: 410 })
export const GET = gone
export const POST = gone
export const PATCH = gone

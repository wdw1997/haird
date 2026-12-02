// Instagram auto-reply was dropped (no Meta business account). The old handler
// accepted unsigned requests, so this now refuses everything. This file can be deleted.
export const dynamic = 'force-dynamic'

const gone = () => new Response('Gone', { status: 410 })
export const GET = gone
export const POST = gone

// Instagram auto-reply was dropped (no Meta business account), so nothing
// connects Instagram any more. This file can be deleted.
export const dynamic = 'force-dynamic'

export async function GET() {
  return new Response('Gone', { status: 410 })
}

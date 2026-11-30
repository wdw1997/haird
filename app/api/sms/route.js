// This was the inbound text-message webhook (customers texting a salon's Twilio
// number and getting AI replies). Customers now chat on the booking page and
// text messages are one-way appointment notifications sent through Alibaba
// Cloud, so nothing calls this any more. The file can be deleted.
export const dynamic = 'force-dynamic'

export async function POST() {
  return new Response('Gone', { status: 410 })
}

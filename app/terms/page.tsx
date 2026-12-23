import Link from 'next/link'
export default function TermsPage() {
  return (
    <div className="min-h-screen bg-white text-zinc-900 py-20 px-6">
      <div className="max-w-3xl mx-auto">
        <Link href="/" className="text-sm font-medium text-zinc-400 hover:text-black mb-8 inline-block">← Back to Home</Link>
        <h1 className="text-3xl font-bold mb-8">Terms of Service</h1>
        <div className="prose prose-zinc text-zinc-600 space-y-6">
          <p>Last updated: December 23, 2026</p>
          <p>Welcome to Veloceia. This website and the Veloceia services are operated and legally owned by Xinwei (Tongxiang) E-Commerce Co., Ltd. (the "Company," "we," "us," or "our").</p>
          <h2 className="text-xl font-semibold text-black mt-8">1. Acceptance of Terms</h2>
          <p>By accessing and using Veloceia (the "Service"), you agree to be bound by these Terms of Service. If you do not agree to these terms, please do not use the Service.</p>

          <h2 className="text-xl font-semibold text-black mt-8">2. Description of Service</h2>
          <p>Veloceia provides AI-powered scheduling and client-communication tools designed specifically for barbers, hairdressers and other hair professionals (“businesses”), such as barbershops, hair salons and independent stylists, including online booking requests (through a booking page and an AI chat assistant), voice note recording, and text message (SMS) appointment notifications.</p>

          <h2 className="text-xl font-semibold text-black mt-8">3. Subscriptions and Payments</h2>
          <p>We offer a free 21-day trial, a Pro plan ($30/month), and a Team plan ($60/month). You can also buy a one-time top-up pack ($9.90). Payments are processed securely via Creem. You can cancel your subscription at any time.</p>
          <p><strong>Our pricing commitment.</strong> Veloceia is priced as a flat subscription, plus optional one-time top-up packs. We do not charge a commission or take a percentage of your bookings or revenue, we do not charge fees for new clients, and we do not charge per booking. Each plan includes a monthly allowance of AI chat replies, voice notes and booking confirmation texts, and you can add more usage with a top-up pack. Third-party charges, such as the message and data rates your customers' mobile carriers may apply, are separate. If we change our pricing or this commitment, we will notify subscribers by email in advance.</p>

          <h2 className="text-xl font-semibold text-black mt-8">4. Text Messaging (SMS) Program</h2>
          <p><strong>Program description.</strong> Veloceia sends appointment notification text messages on behalf of the businesses that use the Service, such as confirmation that a requested appointment time has been confirmed or declined. Messages are sent only to people who have asked a business to book an appointment and have agreed to receive them.</p>
          <p><strong>Consent.</strong> By checking the consent box on a business's booking page and submitting your phone number, you agree to receive notification text messages from Veloceia. Consent is given separately for each booking request.</p>
          <p><strong>Message frequency and cost.</strong> Message frequency varies and depends on your bookings. Message and data rates may apply.</p>
          <p><strong>Opt-out and help.</strong> You can opt out at any time by replying STOP to any message; you will receive one confirmation and no further messages. Reply HELP for help, or contact us at support@veloceia.com. Carriers are not liable for delayed or undelivered messages.</p>
          <p><strong>Privacy.</strong> See our <Link href="/privacy" className="underline">Privacy Policy</Link>. We do not share mobile information or text messaging consent with third parties or affiliates for marketing or promotional purposes.</p>

          <h2 className="text-xl font-semibold text-black mt-8">5. No-Show Protection (Deposits and Cards on File)</h2>
          <p>Businesses can choose to ask some clients for a deposit, or to save a card on file, when they book. This is an agreement between the business and its client. Veloceia does not receive, hold, charge or refund any money, does not see or store card numbers, and is not a party to any deposit or charge. Payments and card storage take place on the business&apos;s own payment page, operated by the business&apos;s payment provider.</p>
          <p>The business decides which clients are asked, the amount (within the limits the Service allows, currently 20% to 50% of the service price), the free-cancellation window, and what to do when a client does not attend. Veloceia never charges a client automatically.</p>
          <p>If you are a business using this feature, you agree that: (a) you alone decide whether to keep, charge, refund or waive each amount; (b) you are responsible for complying with the laws that apply to your business and for the amounts you choose; (c) you are responsible for any chargebacks, bank fees and refund claims relating to payments you collect; (d) your own payment page must show your clients the same authorization wording that our booking page shows; and (e) you will indemnify Veloceia against claims arising from the deposits and charges you choose to collect.</p>
          <p>Veloceia keeps a record of what a client agreed to (the date and time, the wording shown, the booking, and technical information such as IP address and browser type) and of the decisions a business records, so that the business can show them to its bank or payment provider. Keeping these records does not make Veloceia responsible for any payment.</p>

          <h2 className="text-xl font-semibold text-black mt-8">6. Walk-in Line</h2>
          <p>Businesses can offer an online walk-in line. Wait times and positions are estimates only and may change. Joining the line does not guarantee a time or a service. Customers with appointments may be served first, and the business may reorder, skip or remove entries, or pause or close its line at any time.</p>

          <h2 className="text-xl font-semibold text-black mt-8">7. Contact Information</h2>
          <p>If you have any questions about these Terms, please contact us at <strong>support@veloceia.com</strong>.</p>

          <h2 className="text-xl font-semibold text-black mt-8">8. Company Information</h2>
          <p>
            Xinwei (Tongxiang) E-Commerce Co., Ltd. (operating as Veloceia)<br />
            No. 55 Xujiahuan, Jinniu Sector, Wuzhen,<br />
            Tongxiang, Zhejiang, China, 314501
          </p>
        </div>
      </div>
    </div>
  )
}

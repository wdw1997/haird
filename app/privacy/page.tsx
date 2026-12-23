import Link from 'next/link'
export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-white text-zinc-900 py-20 px-6">
      <div className="max-w-3xl mx-auto">
        <Link href="/" className="text-sm font-medium text-zinc-400 hover:text-black mb-8 inline-block">← Back to Home</Link>
        <h1 className="text-3xl font-bold mb-8">Privacy Policy</h1>
        <div className="prose prose-zinc text-zinc-600 space-y-6">
          <p>Last updated: December 23, 2026</p>
          <p>Welcome to Veloceia ("Veloceia," "we," "us," or "our"). Veloceia is an AI-powered scheduling and client-communication platform for barbershops, hair salons, independent stylists and other service businesses. This website and the Veloceia services (the "Service") are operated and legally owned by Xinwei (Tongxiang) E-Commerce Co., Ltd.</p>
          <p>This Privacy Policy explains what information we collect, how we use it, and the choices you have regarding your information.</p>

          <h2 className="text-xl font-semibold text-black mt-8">1. Information We Collect</h2>
          <p><strong>Account information.</strong> When you create an account, we collect your name, email address, and password (stored in encrypted form).</p>
          <p><strong>Client data.</strong> To provide our scheduling and communication features, we collect information you input about your own clients, including their names and phone numbers, appointment details, and any notes you add.</p>
          <p><strong>Voice data.</strong> When you use our voice memo feature, we collect the audio you record and the text generated from transcribing that audio.</p>
          <p><strong>SMS communications.</strong> We collect the content and metadata of text messages sent and received through the Service, including appointment notifications sent on your behalf, opt-out and help requests (such as STOP and HELP), and, where enabled, AI-generated replies and client responses. We also record the consent a person gives to receive text messages when they submit a booking request.</p>
          <p><strong>Google Calendar data.</strong> If you connect Google Calendar, we access your calendar events and free/busy availability solely to schedule, update, check conflicts for, and cancel appointments on your behalf.</p>
          <p><strong>No-show protection records.</strong> If a business turns on deposits or cards on file, then for each booking where it applies we record the date and time the client agreed to the rules, the exact wording shown, the booking details, the client&apos;s phone number, and technical information (IP address and browser type). We also record when a business marks a booking as a no-show and the decision the business makes. We never receive or store card numbers. No-show records are kept separately for each business and are not shared with other businesses. We collect IP addresses and device information strictly for fraud prevention, security, and keeping an audit trail of booking agreements, and retain them only as long as needed to resolve disputes.</p>
          <p><strong>Walk-in line.</strong> If you join a business&apos;s walk-in line, we collect your name, phone number, the service you want, the number of people, and the times you joined and were served. The business uses this to run its line. No text messages are sent for the line. Line records are automatically deleted after about 7 days.</p>
          <p><strong>Usage information.</strong> We may collect information about how you access and use the Service, such as login timestamps, device/browser type, and IP address.</p>

          <h2 className="text-xl font-semibold text-black mt-8">2. How We Use Your Information</h2>
          <p>We use the information described above to provide, operate, and maintain the Service, including appointment scheduling and client management; convert voice memos to text; generate and send AI-drafted SMS replies to your clients on your behalf; check calendar availability to avoid double-booking; monitor and improve performance, security, and reliability; communicate with you about your account; and comply with legal obligations.</p>
          <p>We do not sell your personal information or your clients' personal information to third parties.</p>

          <h2 className="text-xl font-semibold text-black mt-8">3. How We Share Your Information</h2>
          <p>We share information only with service providers that help us operate the Service, under contractual obligations restricting them from using it for their own purposes: Alibaba Cloud (to deliver appointment notification text messages on your behalf), Supabase (to securely host application data), and AI/language model providers (to process voice-to-text, generate SMS reply drafts, and check calendar availability when suggesting appointment times).</p>
          <p>Any data originating from Google Workspace APIs (including Google Calendar event details and free/busy availability data) that is shared with our AI/language model providers is used solely to perform the specific function you requested (such as checking for scheduling conflicts) and is never used by us, or by these providers, to train, retrain, or improve any machine learning or artificial intelligence model, whether foundational or otherwise.</p>
          <p>No mobile information will be shared with third parties/affiliates for marketing/promotional purposes. All other categories exclude text messaging originator opt-in data and consent; this information will not be shared with any third parties.</p>

          <h2 className="text-xl font-semibold text-black mt-8">4. Data Retention</h2>
          <p>We retain your account and client data for as long as your account remains active. If you close your account, we will delete or anonymize your personal information within a reasonable period, except where retention is required by law or to resolve disputes. IP address and browser information in no-show protection records is removed after 12 months; the rest of the record is kept while the business&apos;s account is active.</p>

          <h2 className="text-xl font-semibold text-black mt-8">5. Your Rights and Choices</h2>
          <p>You may contact us at any time to request access to, correction of, or deletion of your personal information, or your clients' personal information you've entered into the Service. You may also opt out of SMS at any time by replying "STOP" to any text message.</p>

          <h2 className="text-xl font-semibold text-black mt-8">6. Data Security</h2>
          <p>We implement appropriate technical and organizational measures to protect your information, including encrypted data transmission (HTTPS/TLS), encrypted password storage, and access controls limiting who can view stored data.</p>

          <h2 className="text-xl font-semibold text-black mt-8">7. International Data Transfer</h2>
          <p>Veloceia is operated from China; however, our service providers (including our SMS delivery providers and hosting infrastructure) may process and store data in the United States or other countries. By using the Service, you understand your information may be transferred to and processed in a country other than your own.</p>

          <h2 className="text-xl font-semibold text-black mt-8">8. Children's Privacy</h2>
          <p>The Service is not directed to individuals under the age of 13, and we do not knowingly collect personal information from children under 13.</p>

          <h2 className="text-xl font-semibold text-black mt-8">9. Changes to This Policy</h2>
          <p>We may update this Privacy Policy from time to time. If we make material changes, we will update the "Last updated" date above and, where appropriate, notify you directly.</p>

          <h2 className="text-xl font-semibold text-black mt-8">10. Contact Us</h2>
          <p>If you have any questions about this Privacy Policy or wish to exercise your data rights, please contact us at <strong>support@veloceia.com</strong>.</p>

          <h2 className="text-xl font-semibold text-black mt-8">11. Company Information</h2>
          <p>
            Xinwei (Tongxiang) E-Commerce Co., Ltd. (operating as Veloceia)<br />
            No. 55 Xujiahuan, Jinniu Sector, Wuzhen,<br />
            Tongxiang, Zhejiang, China, 314501
          </p>

          <h2 className="text-xl font-semibold text-black mt-8">12. Google API Services Usage Disclosure</h2>
          <p>Veloceia's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.</p>
          <p>Specifically, regarding your Google Calendar data: we request access to the <code>https://www.googleapis.com/auth/calendar.events</code> and <code>https://www.googleapis.com/auth/calendar.freebusy</code> scopes solely to enable appointment scheduling, availability checking, updating, and cancellation directly through our platform.</p>
          <p>We do not use, transfer, or sell Google user data (including raw, aggregated, anonymized, or derived data) to create, train, or improve foundational or generalized machine learning or artificial intelligence models, nor do we permit our third-party AI service providers to do so.</p>
        </div>
      </div>
    </div>
  )
}

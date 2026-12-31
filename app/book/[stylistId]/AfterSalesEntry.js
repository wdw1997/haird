'use client'
import Link from 'next/link'

// Independent after-sales entry mounted at the bottom of the booking page.
// It only links to the after-sales pages — the booking form, deposit/payment,
// queue and chat all live elsewhere and are untouched by this component.

export default function AfterSalesEntry({ stylistId, biz }) {
  return (
    <div style={{ marginTop: 28, paddingTop: 18, borderTop: '1px solid #eee', textAlign: 'center' }}>
      <p style={{ fontSize: 13, color: '#666', margin: 0, lineHeight: 1.5 }}>
        Not happy with a recent visit, or need a redo?
        {biz?.business_name ? ` Let ${biz.business_name} know.` : ' Let the shop know.'}
      </p>
      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 }}>
        <Link
          href={`/after-sales/submit/${stylistId}`}
          style={{ padding: '10px 16px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', color: '#2563eb', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
        >
          Submit after-sales request
        </Link>
        <Link
          href="/after-sales/track"
          style={{ padding: '10px 16px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', color: '#374151', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
        >
          Check request status
        </Link>
      </div>
    </div>
  )
}

'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase-client'

// Conversation History: every chat / text exchanged with clients, newest conversation first.
export default function InboxPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [data, setData] = useState({ conversations: [], timezone: 'America/New_York', truncated: false })
  const [openKey, setOpenKey] = useState(null)

  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) { setError('Please log in first.'); return }
        const res = await fetch('/api/inbox', { headers: { Authorization: `Bearer ${session.access_token}` } })
        const json = await res.json()
        if (!res.ok) { setError(json.error || 'Could not load the conversation history.'); return }
        setData(json)
      } catch {
        setError('Network error. Please try again.')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const when = (iso) => new Date(iso).toLocaleString('en-US', {
    timeZone: data.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="text-sm text-gray-500 hover:text-gray-800">← Back to Home</Link>
        <h1 className="mt-3 mb-1 text-2xl font-bold text-gray-900">Conversation History</h1>
        <p className="mb-5 text-sm text-gray-500">Chats and texts with your clients, newest first. Tap one to read it.</p>

        {loading && <p className="text-sm text-gray-500">Loading…</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!loading && !error && data.conversations.length === 0 && (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
            No conversations yet. When a client chats with the AI on your booking page, it will show up here.
          </div>
        )}

        <div className="space-y-3">
          {data.conversations.map((c) => {
            const open = openKey === c.key
            const last = c.messages[c.messages.length - 1]
            return (
              <div key={c.key} className="rounded-2xl border border-gray-200 bg-white shadow-sm">
                <button
                  onClick={() => setOpenKey(open ? null : c.key)}
                  className="flex w-full items-start justify-between gap-3 rounded-2xl p-4 text-left"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900">
                      {c.name || c.phone || 'Website visitor'}
                      {c.name && c.phone ? <span className="ml-2 text-sm font-normal text-gray-500">{c.phone}</span> : null}
                    </div>
                    <div className="mt-0.5 truncate text-sm text-gray-500">{last?.body}</div>
                  </div>
                  <div className="shrink-0 text-right text-xs text-gray-400">
                    <div>{when(c.last_at)}</div>
                    <div>{c.count} message{c.count === 1 ? '' : 's'} · {c.channel}</div>
                  </div>
                </button>
                {open && (
                  <div className="space-y-2 border-t border-gray-100 p-4">
                    {c.messages.map((m) => (
                      <div key={m.id} className={`flex ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap ${m.direction === 'outbound' ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-900'}`}>
                          {m.body}
                          <div className={`mt-1 text-[10.5px] ${m.direction === 'outbound' ? 'text-gray-400' : 'text-gray-400'}`}>
                            {m.direction === 'outbound' ? 'AI / you' : 'Client'} · {when(m.created_at)}
                          </div>
                        </div>
                      </div>
                    ))}
                    {c.count > c.messages.length && <p className="text-center text-xs text-gray-400">Showing the latest {c.messages.length} of {c.count} messages.</p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {data.truncated && <p className="mt-4 text-center text-xs text-gray-400">Showing the most recent messages only.</p>}
      </div>
    </div>
  )
}

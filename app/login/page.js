'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase-client'

// Sign-in page. Both methods send the person back to /auth/callback, which
// already creates their `stylists` row on first login and then goes to "/".
export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  // Already signed in -> straight to the dashboard.
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) router.replace('/')
    })
  }, [router])

  const callbackUrl = () => `${window.location.origin}/auth/callback`

  const signInWithGoogle = async () => {
    setError('')
    setBusy(true)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: callbackUrl() },
    })
    // On success the browser is redirected to Google, so we only land here on failure.
    if (error) { setError(error.message); setBusy(false) }
  }

  const sendMagicLink = async (e) => {
    e.preventDefault()
    const clean = email.trim()
    if (!clean) return
    setError('')
    setBusy(true)
    const { error } = await supabase.auth.signInWithOtp({
      email: clean,
      options: { emailRedirectTo: callbackUrl() },
    })
    setBusy(false)
    if (error) setError(error.message)
    else setSent(true)
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 font-sans flex flex-col">
      <nav className="px-6 py-6 max-w-6xl w-full mx-auto">
        <Link href="/" className="text-xl font-bold tracking-tighter">Veloceia.</Link>
      </nav>

      <main className="flex-1 flex items-center justify-center px-6 pb-24">
        <div className="w-full max-w-sm">
          <h1 className="text-3xl font-bold tracking-tight mb-2 text-center">Welcome</h1>
          <p className="text-zinc-500 text-center mb-8">Log in or create your free account.</p>

          <button
            onClick={signInWithGoogle}
            disabled={busy}
            className="w-full py-3 rounded-full bg-black text-white font-medium hover:bg-zinc-800 transition disabled:opacity-50"
          >
            Continue with Google
          </button>

          <div className="flex items-center gap-3 my-6 text-xs text-zinc-400">
            <div className="flex-1 h-px bg-zinc-200" />
            or
            <div className="flex-1 h-px bg-zinc-200" />
          </div>

          {sent ? (
            <p className="text-center text-sm text-zinc-600 bg-zinc-100 rounded-xl p-4">
              Check <strong>{email.trim()}</strong> for a sign-in link.
            </p>
          ) : (
            <form onSubmit={sendMagicLink} className="space-y-3">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-4 py-3 rounded-xl border border-zinc-300 focus:outline-none focus:border-black"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-full bg-zinc-100 text-zinc-900 font-medium hover:bg-zinc-200 transition disabled:opacity-50"
              >
                Email me a sign-in link
              </button>
            </form>
          )}

          {error && <p className="mt-4 text-sm text-red-600 text-center">{error}</p>}

          <p className="mt-8 text-xs text-zinc-400 text-center">
            By continuing you agree to our <Link href="/terms" className="underline">Terms</Link> and{' '}
            <Link href="/privacy" className="underline">Privacy Policy</Link>.
          </p>
        </div>
      </main>
    </div>
  )
}

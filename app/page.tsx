'use client'
import Link from 'next/link'
import { useEffect, useState, Suspense } from 'react'
import { supabase } from '@/lib/supabase-client'
import { unlockMessage } from '@/lib/unlock-message'
import { computeUsage } from '@/lib/usage'
import { useRouter, useSearchParams } from 'next/navigation'

// Team Salon is on sale. Set to false to show it as "coming soon" again
// (also remove 'team' from SELLABLE_PLANS in app/api/checkout/route.js).
const TEAM_ON_SALE = true

function HomeContent() {
  const [session, setSession] = useState<any>(undefined)
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [stylist, setStylist] = useState<any>(null)
  const [calendarMsg, setCalendarMsg] = useState('')
  // true once we know this owner hasn't saved their salon details yet
  const [needsSetup, setNeedsSetup] = useState(false)
  // What each plan / the top-up pack includes, from the database (null until loaded).
  const [plans, setPlans] = useState<any>(null)
  const router = useRouter()
  const searchParams = useSearchParams()

  const refreshStylist = () => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      if (session) {
        supabase
          .from('stylists')
          .select('*')
          .eq('auth_user_id', session.user.id)
          .maybeSingle()
          .then(async ({ data }) => {
            setStylist(data)
            if (!data) return
            // New owner with no salon details yet -> first-run setup wizard.
            // "Skip for now" is remembered per browser so it only nags once.
            const { data: biz } = await supabase
              .from('business_settings')
              .select('business_name')
              .eq('stylist_id', data.id)
              .maybeSingle()
            const incomplete = !biz?.business_name
            setNeedsSetup(incomplete)
            let skipped = false
            try { skipped = !!localStorage.getItem('onboarding_skipped') } catch {}
            if (incomplete && !skipped && !searchParams.get('calendar')) router.replace('/onboarding')
          })
      }
    })
  }

  useEffect(() => {
    refreshStylist()
    fetch('/api/plans').then(r => (r.ok ? r.json() : null)).then(d => { if (d?.plans) setPlans(d.plans) }).catch(() => {})
  }, [])

  useEffect(() => {
    const calendarStatus = searchParams.get('calendar')
    const messages: Record<string, string> = {
      connected: '✅ Google Calendar connected successfully',
      cancelled: 'Authorization cancelled',
      missing_permission: '⚠️ Google did not give calendar access, so nothing was connected. On the Google screen, tick "Select all" (both calendar options), then press Continue.',
      no_refresh_token: '⚠️ No valid authorization received. Please reconnect (if you\'ve authorized before, revoke access in your Google account permissions and try again).',
      save_failed: '❌ Failed to save authorization. Please try again or contact support.',
      error: '❌ Connection failed. Please try again.',
    }
    // Came back from Google while in the setup wizard -> return to it.
    let resumeWizard = false
    try { resumeWizard = !!calendarStatus && !!localStorage.getItem('onboarding_resume') } catch {}
    if (resumeWizard) {
      try { localStorage.removeItem('onboarding_resume') } catch {}
      const unlockParam = searchParams.get('unlock')
      router.replace(`/onboarding?step=4&calendar=${encodeURIComponent(calendarStatus as string)}${unlockParam ? `&unlock=${encodeURIComponent(unlockParam)}` : ''}`)
      return
    }
    if (calendarStatus && messages[calendarStatus]) {
      const bonus = calendarStatus === 'connected' ? unlockMessage(searchParams.get('unlock')) : ''
      setCalendarMsg(messages[calendarStatus] + (bonus ? ' — ' + bonus : ''))
      refreshStylist()
    }
  }, [searchParams])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    window.location.reload()
  }

  const handleConnectGoogle = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const res = await fetch('/api/google/auth', {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
    const data = await res.json()
    if (data.url) window.location.href = data.url
    else alert(data.error || 'Connection failed')
  }

  const isCalendarConnected = !!stylist?.google_cal_refresh_token_encrypted

  const handleCalendarButtonClick = () => {
    if (isCalendarConnected) {
      window.open(
        'https://calendar.google.com/calendar/',
        '_blank',
        'noopener,noreferrer'
      )
    } else {
      handleConnectGoogle()
    }
  }

  // Checkout links used to be plain <a href="/api/checkout?...&stylist=...">
  // tags — that meant the endpoint had to accept an unauthenticated
  // stylist id from the URL. Now the endpoint requires a session and always
  // checks out for the logged-in stylist, so this has to be a fetch with
  // the auth token instead of a bare link. openInNewTab mirrors the old
  // target="_blank" behavior for the plan-upgrade buttons.
  const goToCheckout = async (plan: 'pro' | 'team' | 'addon') => {
    if (checkoutBusy) return
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    setCheckoutBusy(true)
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ plan }),
      })
      const data = await res.json()
      if (data.url) {
        // Always go to the payment page in THIS tab. window.open() after a network wait is
        // silently blocked by phone browsers (it no longer counts as a direct tap), which is
        // why the Pro / Team buttons did nothing on mobile. The payment page returns to "/" when done.
        window.location.href = data.url
        return // leave the buttons disabled while the browser navigates away
      }
      alert(data.error || 'Failed to start checkout')
    } catch {
      alert('Failed to start checkout — please try again later')
    }
    setCheckoutBusy(false)
  }

  // Note: we used to show a bare "Loading..." screen here while the Supabase
  // session check was in flight. That meant anything that reads the page
  // without running our client JS to completion (crawlers, link previews,
  // Google's OAuth branding verification) saw a blank loading state instead
  // of content describing what Veloceia does. Now we render the public
  // marketing page immediately by default, and only switch to the dashboard
  // once we've confirmed there's a logged-in session.
  if (session) {
    const usage = computeUsage(stylist)
    const unlockParam = searchParams.get('unlock')
    // Connected earlier (or got an error) but never unlocked: offer a reconnect — except when
    // we already know this Google account can't unlock again.
    const unlockBlocked = unlockParam === 'google_already_used' || unlockParam === 'trial_expired'
    const showUnlockPrompt = usage.migrated && usage.trialActive && !usage.unlocked && !unlockBlocked
    const nameList = (ms: any[]) => ms.map((m: any) => m.label.toLowerCase()).join(', ')
    const planText = (key: string, fallback: string) => {
      const p = plans?.[key]
      return p ? `${p.chat} AI chats · ${p.voice} voice · ${p.confirm_sms} confirmation texts / month` : fallback
    }
    const addon = plans?.addon
    const barColor = (level: string, kind: string) =>
      level === 'full' ? 'bg-red-500' : level === 'warn' ? 'bg-yellow-500' : kind === 'chat' ? 'bg-blue-600' : 'bg-black'

    return (
      <div className="min-h-screen bg-gray-50 px-6 py-10">
        <div className="mx-auto max-w-md">
          <header className="mb-8 text-center">
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">Veloceia</h1>
            <p className="text-sm text-gray-500 mt-2">Voice Notes & AI Booking Assistant</p>
          </header>

          {needsSetup && (
            <Link href="/onboarding" className="mb-6 block rounded-xl border border-amber-200 bg-amber-50 p-3 text-center text-sm font-medium text-amber-900">
              👋 Finish setting up your business — takes about 2 minutes →
            </Link>
          )}

          {calendarMsg && (
            <div className="mb-6 rounded-xl bg-blue-50 text-blue-700 text-sm p-3 text-center">
              {calendarMsg}
            </div>
          )}

          {/* Trial over: everything is paused until they upgrade (a top-up pack would not help) */}
          {usage.state === 'trial_expired' && (
            <div className="mb-6 rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
              <div className="font-bold mb-1">⛔ Your free trial has ended</div>
              <p className="mb-3">Your AI assistant is paused and customers can't chat with it. Upgrade to a paid plan to turn it back on.</p>
              <Link href="#upgrade" className="block text-center bg-red-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-red-700 transition">
                See plans
              </Link>
            </div>
          )}

          {/* An allowance ran out */}
          {usage.state === 'exhausted' && (
            <div className="mb-6 rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
              <div className="font-bold mb-1">⛔ Limit reached</div>
              <p className="mb-3">You've used all your {nameList(usage.full)}, so {usage.full.length > 1 ? 'those features are' : 'that feature is'} paused. Buy a top-up pack or upgrade your plan to continue.</p>
              <div className="flex gap-2">
                {usage.canTopUp && (
                  <button onClick={() => goToCheckout('addon')} disabled={checkoutBusy} className="disabled:opacity-60 flex-1 text-center bg-red-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-red-700 transition border-0 cursor-pointer">
                    $9.90 Buy Top-up Pack
                  </button>
                )}
                <Link href="#upgrade" className="flex-1 text-center bg-white border border-red-300 text-red-600 text-xs font-bold py-2 rounded-lg hover:bg-red-50 transition">
                  Upgrade Plan
                </Link>
              </div>
            </div>
          )}

          {/* Getting close */}
          {usage.state === 'near' && (
            <div className="mb-6 rounded-xl bg-yellow-50 border border-yellow-200 p-3 text-sm text-yellow-800 text-center">
              You've used over 80% of your {nameList(usage.near)}. Keep an eye on it.
            </div>
          )}

          {/* One-time bonus for connecting Google */}
          {showUnlockPrompt && (
            <div className="mb-6 rounded-xl bg-blue-50 border border-blue-200 p-4 text-sm text-blue-800">
              <div className="font-bold mb-1">🎁 Unlock a bonus</div>
              <p className="mb-3">
                {needsSetup ? 'Finish your business details, then connect Google Calendar' : isCalendarConnected ? 'Reconnect your Google account' : 'Connect Google Calendar'} to get{' '}
                {plans?.unlocked ? `${plans.unlocked.chat} AI chats, ${plans.unlocked.voice} voice recordings and ${plans.unlocked.confirm_sms} confirmation texts` : 'a much bigger allowance'}.
                One time per Google account. On the Google screen, tick <strong>Select all</strong> (both calendar options) before pressing Continue, otherwise the calendar cannot be used.
              </p>
              {needsSetup ? (
                <Link href="/onboarding" className="block w-full text-center bg-blue-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-blue-700 transition">
                  Finish setup
                </Link>
              ) : (
                <button onClick={handleConnectGoogle} className="w-full bg-blue-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-blue-700 transition border-0 cursor-pointer">
                  {isCalendarConnected ? 'Reconnect Google' : 'Connect Google Calendar'}
                </button>
              )}
            </div>
          )}

          <div className={`mb-6 rounded-2xl bg-white p-5 shadow-sm border border-gray-100 ${usage.loading ? 'invisible min-h-[220px]' : ''}`}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm font-medium text-gray-500">Current Plan</span>
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full uppercase ${usage.paid ? 'bg-black text-white' : 'bg-gray-100 text-gray-600'}`}>
                {usage.paid ? stylist?.plan_type : usage.unlocked ? 'Free · Bonus' : 'Free trial'}
              </span>
            </div>
            {usage.trialDaysLeft !== null && (
              <p className={`mb-4 text-xs ${usage.trialDaysLeft <= 3 ? 'font-semibold text-amber-700' : 'text-gray-400'}`}>
                {usage.trialDaysLeft} {usage.trialDaysLeft === 1 ? 'day' : 'days'} left in your free trial
              </p>
            )}
            {usage.trialExpired && <p className="mb-4 text-xs font-semibold text-red-600">Free trial ended</p>}
            {usage.trialDaysLeft === null && !usage.trialExpired && <div className="mb-3" />}
            <div className="space-y-3">
              {usage.meters.map((m: any) => (
                <div key={m.kind}>
                  <div className="flex justify-between text-xs text-gray-500 mb-1">
                    <span>{m.icon} {m.label}</span>
                    <span>{m.used} / {m.limit} {m.unit}{m.bonus ? ` (incl. top-up +${m.bonus})` : ''}</span>
                  </div>
                  <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className={`h-full transition-all ${barColor(m.level, m.kind)}`} style={{ width: `${Math.min(100, m.percent)}%` }} />
                  </div>
                </div>
              ))}
            </div>
            {usage.paid && <p className="mt-3 text-[11px] text-gray-400">Usage resets with each monthly renewal.</p>}
            {usage.canTopUp && (
              <button onClick={() => goToCheckout('addon')} disabled={checkoutBusy} className="disabled:opacity-60 mt-4 w-full flex items-center justify-center gap-2 rounded-xl border border-gray-200 py-2.5 text-xs font-bold text-gray-700 hover:bg-gray-50 transition cursor-pointer">
                ⛽ $9.90 Buy Top-up Pack{addon ? ` (+${addon.chat} chats · +${addon.voice} voice · +${addon.confirm_sms} texts)` : ''}
              </button>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <Link href="/record" className="flex items-center justify-center gap-3 rounded-2xl bg-black p-4 text-base font-medium text-white shadow-md transition-transform hover:scale-[1.01] active:scale-95">
              <span className="text-xl">🎙️</span> Record Notes
            </Link>
            <Link href="/queue" className="flex items-center justify-center gap-3 rounded-2xl bg-white border border-gray-200 p-4 text-base font-medium text-gray-900 shadow-sm transition-transform hover:scale-[1.01] active:scale-95">
              <span className="text-xl">💈</span> Walk-in Line
            </Link>
            <Link href="/clients" className="flex items-center justify-center gap-3 rounded-2xl bg-white border border-gray-200 p-4 text-base font-medium text-gray-900 shadow-sm transition-transform hover:scale-[1.01] active:scale-95">
              <span className="text-xl">👥</span> Client List
            </Link>
            <Link href="/inbox" className="flex items-center justify-center gap-3 rounded-2xl bg-white border border-gray-200 p-4 text-base font-medium text-gray-900 shadow-sm transition-transform hover:scale-[1.01] active:scale-95">
              <span className="text-xl">📨</span> Conversation History
            </Link>

            <button
              onClick={handleCalendarButtonClick}
              className={`flex w-full items-center justify-center gap-3 rounded-2xl p-4 text-base font-medium text-white shadow-sm transition-transform hover:scale-[1.01] active:scale-95 border-0 cursor-pointer ${
                isCalendarConnected ? 'bg-green-600 hover:bg-green-700' : 'bg-[#4285F4]'
              }`}
            >
              <span className="text-xl">📅</span> {isCalendarConnected ? '✓ Connected — tap to view calendar' : 'Connect Google Calendar'}
            </button>

            <Link href="/settings" className="flex items-center justify-center gap-3 rounded-2xl bg-white border border-gray-200 p-4 text-base font-medium text-gray-900 shadow-sm transition-transform hover:scale-[1.01] active:scale-95">
              <span className="text-xl">⚙️</span> Business Settings
            </Link>
          </div>

          <div id="upgrade" className="mt-8 rounded-2xl bg-white p-5 shadow-sm border border-gray-100">
            <h2 className="text-base font-bold text-gray-900 mb-1">Upgrade Plan</h2>
            <p className="text-xs text-gray-400 mb-1">More AI chat, voice recognition and confirmation texts</p>
            <p className="text-xs font-medium text-emerald-700 mb-4">Flat monthly price. No commission, no new-client fees, no per-booking fees.</p>
            <div className="flex flex-col gap-3">
              <button onClick={() => goToCheckout('pro')} disabled={checkoutBusy} className="disabled:opacity-60 w-full flex items-center justify-between rounded-xl bg-gray-900 p-3.5 text-white transition hover:bg-gray-800 border-0 cursor-pointer">
                <div>
                  <div className="font-medium text-sm">Upgrade to Solo Pro</div>
                  <div className="text-[11px] text-gray-400">{planText('pro', 'More AI chat, voice and confirmation-text capacity')}</div>
                </div>
                <span className="text-xs font-bold bg-white/20 px-2 py-1 rounded-md">$30/mo</span>
              </button>
              {TEAM_ON_SALE ? (
                <button onClick={() => goToCheckout('team')} disabled={checkoutBusy} className="disabled:opacity-60 w-full flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-gray-900 transition hover:bg-gray-100 cursor-pointer">
                  <div>
                    <div className="font-medium text-sm">Upgrade to Team</div>
                    <div className="text-[11px] text-gray-500">{planText('team', 'The most capacity, for busy shops')}</div>
                  </div>
                  <span className="text-xs font-bold bg-gray-200 px-2 py-1 rounded-md">$60/mo</span>
                </button>
              ) : (
                <div className="w-full flex items-center justify-between rounded-xl border border-dashed border-gray-200 bg-white p-3.5 text-gray-400">
                  <div>
                    <div className="font-medium text-sm">Team</div>
                    <div className="text-[11px]">For shops with several barbers or stylists</div>
                  </div>
                  <span className="text-xs font-bold bg-gray-100 px-2 py-1 rounded-md">Coming soon</span>
                </div>
              )}
            </div>
          </div>

          <button onClick={handleLogout} className="mt-8 w-full rounded-xl py-3 text-sm font-medium text-gray-400 hover:text-gray-600 transition-colors">
            Log Out
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 font-sans selection:bg-zinc-200">
      <nav className="flex items-center justify-between px-6 py-6 max-w-6xl mx-auto">
        <div className="text-xl font-bold tracking-tighter">Veloceia.</div>
        <div className="flex items-center gap-6">
          <Link href="/affiliate" className="text-sm font-medium hover:text-zinc-500 transition-colors">
            Affiliate
          </Link>
          <Link href="/login" className="text-sm font-medium hover:text-zinc-500 transition-colors">
            Log in
          </Link>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto px-6 pt-20 pb-20 text-center">
        <div className="text-indigo-600 text-sm font-semibold tracking-widest uppercase mb-4">
          Your AI Front Desk
        </div>
        <h1 className="text-5xl md:text-7xl font-bold tracking-tighter leading-tight mb-6">
          Focus on the hair.<br className="hidden md:block"/> Let AI handle the rest.
        </h1>
        <p className="text-lg md:text-xl text-zinc-500 max-w-2xl mx-auto mb-10">
          Veloceia is your smart voice & AI chat assistant for barbers and hair stylists.
          Record every cut and color with your voice, let an AI assistant answer your clients' questions on your booking page, and sync your appointments seamlessly with Google Calendar.
          Take online bookings and manage a live walk-in queue from the same place.
        </p>
        <Link href="/login" className="inline-block bg-black text-white px-8 py-4 rounded-full font-medium hover:scale-105 transition-transform duration-300">
          Start for Free
        </Link>
        <p className="mt-5 text-sm text-zinc-500">
          No commission &middot; No new-client fees &middot; No per-booking fees
        </p>
      </main>
      {/* Feature grid — each card pairs a real capability with a small preview
          of what it actually looks like in the product, instead of a stock
          screenshot or an abstract icon. */}
      <section className="max-w-6xl mx-auto px-6 pb-24">
        <div className="grid md:grid-cols-3 gap-6">

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">Never Lose a Cut or Color Again</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Say it out loud after every appointment. Veloceia transcribes it and files it under the client automatically — no more scribbled notes on the counter.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="flex justify-between items-center mb-3">
                <span className="text-xs font-semibold text-zinc-700">Recent notes</span>
                <span className="text-xs text-zinc-400">today</span>
              </div>
              <div className="space-y-2.5">
                {[
                  ['Sarah M.', 'Balayage + 20vol toner', '2m ago'],
                  ['James K.', 'Skin fade, #1 sides, #3 top', '1h ago'],
                  ['Priya D.', 'Root touch-up + gloss', '3h ago'],
                ].map(([name, formula, time]) => (
                  <div key={name} className="flex justify-between items-center bg-white rounded-lg px-3 py-2 border border-zinc-100">
                    <div>
                      <div className="text-xs font-semibold text-zinc-800">{name}</div>
                      <div className="text-[11px] text-zinc-400">{formula}</div>
                    </div>
                    <span className="text-[10px] text-zinc-400 shrink-0 ml-2">{time}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">AI Replies While You Cut</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Booking questions come in through the AI chat on your booking page. Your AI assistant checks your rules and answers in seconds, in your voice.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="flex justify-between items-center mb-3">
                <span className="text-xs font-semibold text-zinc-700">Reply sent</span>
                <span className="text-xs text-zinc-400">just now</span>
              </div>
              <div className="space-y-2 text-xs text-zinc-600">
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Read the question</div>
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Checked your booking rules</div>
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Matched your tone of voice</div>
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Sent as SMS</div>
              </div>
              <div className="flex justify-between items-center mt-3 pt-3 border-t border-zinc-200 text-xs">
                <span className="text-zinc-400">Answered in</span>
                <span className="font-bold text-zinc-800">8 seconds</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">Every Conversation, One Inbox</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Web chats and booking requests land in the same place as notes and booking history — nothing lives in three different apps.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="text-xs font-semibold text-zinc-700 mb-3">Sarah M.</div>
              <div className="space-y-2">
                {['Last message', 'Cut & color history', 'Next appointment'].map((row) => (
                  <div key={row} className="flex justify-between items-center bg-white rounded-lg px-3 py-2 border border-zinc-100">
                    <span className="text-xs text-zinc-600">{row}</span>
                    <span className="text-xs font-medium text-indigo-600">View</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">Books Straight to Your Calendar</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Connect Google Calendar once. Every AI-booked appointment shows up instantly, and it always double-checks you're free first.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-8 h-8 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">G</div>
                <div>
                  <div className="text-xs font-semibold text-zinc-800">Google Calendar</div>
                  <div className="text-[11px] text-zinc-400">Synced automatically</div>
                </div>
              </div>
              <div className="space-y-2 text-xs text-zinc-600">
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Checked availability</div>
                <div className="flex items-center gap-2"><span className="text-indigo-600">✓</span> Event created</div>
                <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full border-2 border-zinc-300 inline-block"></span> Reminder scheduled</div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">See Your Usage at a Glance</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Track AI chats, voice notes and confirmation texts against your plan in real time, right from your dashboard — no surprises mid-cycle.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4 space-y-4">
              <div>
                <div className="flex justify-between text-[11px] text-zinc-500 mb-1">
                  <span>AI Chat Replies</span><span>520/1,300</span>
                </div>
                <div className="h-1.5 w-full bg-zinc-200 rounded-full overflow-hidden">
                  <div className="h-full bg-indigo-600 rounded-full" style={{ width: '40%' }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-zinc-500 mb-1">
                  <span>Voice Note Recognition</span><span>142/350</span>
                </div>
                <div className="h-1.5 w-full bg-zinc-200 rounded-full overflow-hidden">
                  <div className="h-full bg-zinc-900 rounded-full" style={{ width: '41%' }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-zinc-500 mb-1">
                  <span>Booking Confirmation Texts</span><span>88/350</span>
                </div>
                <div className="h-1.5 w-full bg-zinc-200 rounded-full overflow-hidden">
                  <div className="h-full bg-zinc-900 rounded-full" style={{ width: '25%' }} />
                </div>
              </div>
              <div className="text-[11px] text-zinc-400 pt-1">Resets every billing cycle</div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">Meets Clients Where They Book</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              A booking page with an AI chat assistant, a tap-to-call number for clients who prefer a person, and a confirmation text once you approve a time.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4 space-y-2">
              <div className="flex justify-between items-center bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                <span className="text-xs text-zinc-700">💬 AI chat on your booking page</span>
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Active
                </span>
              </div>
              <div className="flex justify-between items-center bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                <span className="text-xs text-zinc-700">📞 Tap-to-call</span>
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Ready
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">Walk-in Line / Live Queue</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Let walk-ins join from their phone and follow their place in line in real time. No app, no guesswork — just a smoother shop.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="flex justify-between items-center mb-3">
                <span className="text-xs font-semibold text-zinc-700">Live queue</span>
                <span className="text-xs text-zinc-400">3 waiting</span>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between items-center bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                  <span className="text-xs text-zinc-700">001 · Haircut</span>
                  <span className="text-xs font-semibold text-zinc-800">Next up</span>
                </div>
                <div className="flex justify-between items-center bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                  <span className="text-xs text-zinc-700">002 · In the chair</span>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Serving
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-100 p-8">
            <h3 className="font-bold text-lg text-zinc-900 mb-2">After-Sales & Rework Requests</h3>
            <p className="text-zinc-500 text-sm leading-relaxed mb-6">
              Give unhappy clients a private link to submit rework or quality feedback with photos — catch issues early before they turn into public bad reviews.
            </p>
            <div className="rounded-xl bg-zinc-50 p-4">
              <div className="flex justify-between items-center mb-3">
                <span className="text-xs font-semibold text-zinc-700">After-sales ticket</span>
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">Rework · New</span>
              </div>
              <div className="space-y-2">
                <div className="bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                  <span className="text-xs text-zinc-700">Haircut · &quot;Sides feel a bit uneven&quot;</span>
                </div>
                <div className="bg-white rounded-lg px-3 py-2.5 border border-zinc-100">
                  <span className="text-xs text-zinc-700">2 photos attached · Ticket #AS-104</span>
                </div>
              </div>
              <div className="text-[11px] text-zinc-400 pt-1">Private to your shop · No public review</div>
            </div>
          </div>

        </div>

        <div className="text-center mt-12">
          <Link href="/login" className="inline-flex items-center gap-2 bg-gradient-to-r from-indigo-600 to-violet-600 text-white px-8 py-4 rounded-full font-medium hover:scale-105 transition-transform duration-300">
            Try it yourself — it's free →
          </Link>
        </div>
      </section>

      <section className="py-24 px-6">
        <div className="max-w-3xl mx-auto text-center">
          <h2 className="text-3xl font-bold tracking-tight mb-4">Smart no-show protection</h2>
          <p className="text-zinc-500 mb-10">
            Ask for a deposit or a card on file, only from the clients you choose. You set the rules and the amount,
            and the money goes straight to you. Veloceia never touches your clients&apos; cards or your money.
          </p>
          <div className="grid gap-4 sm:grid-cols-3 text-left">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="font-semibold mb-1">Your rules</p>
              <p className="text-sm text-zinc-500">New clients, repeat no-shows, long services or weekends. You pick, and everything is based on your own booking history.</p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="font-semibold mb-1">Your money</p>
              <p className="text-sm text-zinc-500">Clients pay a deposit or save a card on your own payment page. Nothing passes through Veloceia.</p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="font-semibold mb-1">Your decision</p>
              <p className="text-sm text-zinc-500">Nothing is ever charged automatically. You mark a no-show and choose what to do. Veloceia keeps the record of what your client agreed to.</p>
            </div>
          </div>
          <p className="mt-6 text-xs text-zinc-400">Included on every plan.</p>
        </div>
      </section>

      <section className="bg-zinc-50 py-24 px-6 border-y border-zinc-100">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl font-bold tracking-tight mb-4">Simple, transparent pricing</h2>
            <p className="text-zinc-500">Flat monthly price. Upgrade when you need more power.</p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {['No commission', 'No new-client fees', 'No per-booking fees'].map((t) => (
                <span key={t} className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-700">
                  ✓ {t}
                </span>
              ))}
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <div className="bg-white p-8 rounded-3xl border border-zinc-100 shadow-sm flex flex-col">
              <h3 className="text-xl font-medium mb-2">Free Trial</h3>
              <div className="text-4xl font-bold mb-6">$0<span className="text-lg text-zinc-400 font-normal"> / 21 days</span></div>
              <ul className="text-zinc-500 space-y-3 mb-8 flex-1 text-sm">
                <li>• 50 AI Chat Replies</li>
                <li>• 5 Voice Notes</li>
                <li>• 2 Booking Confirmation Texts</li>
                <li>• Connect Google Calendar to unlock 200 / 50 / 20</li>
                <li>• Booking page, calendar &amp; client list stay free</li>
              </ul>
              <Link href="/login" className="block text-center w-full py-3 rounded-xl bg-zinc-100 text-zinc-900 font-medium hover:bg-zinc-200 transition">
                Sign Up
              </Link>
            </div>

            <div className="bg-black text-white p-8 rounded-3xl shadow-xl flex flex-col relative transform md:-translate-y-4">
              <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-white text-black text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider">
                Most Popular
              </div>
              <h3 className="text-xl font-medium mb-2">Solo Pro</h3>
              <div className="text-4xl font-bold mb-6">$30<span className="text-lg text-zinc-400 font-normal">/mo</span></div>
              <ul className="text-zinc-400 space-y-3 mb-8 flex-1 text-sm">
                <li>• 1,300 AI Chat Replies/mo</li>
                <li>• 350 Voice Notes/mo</li>
                <li>• 350 Booking Confirmation Texts/mo</li>
                <li>• Priority Support</li>
              </ul>
              <Link href="/login" className="block text-center w-full py-3 rounded-xl bg-white text-black font-medium hover:bg-zinc-200 transition">
                Upgrade to Pro
              </Link>
            </div>

            <div className="bg-white p-8 rounded-3xl border border-zinc-100 shadow-sm flex flex-col">
              <h3 className="text-xl font-medium mb-2">Team</h3>
              <div className="text-4xl font-bold mb-6">$60<span className="text-lg text-zinc-400 font-normal">/mo</span></div>
              <ul className="text-zinc-500 space-y-3 mb-8 flex-1 text-sm">
                <li>• 5,000 AI Chat Replies/mo</li>
                <li>• 1,000 Voice Notes/mo</li>
                <li>• 700 Booking Confirmation Texts/mo</li>
                <li>• Perfect for small shops</li>
              </ul>
              {TEAM_ON_SALE ? (
                <Link href="/login" className="block text-center w-full py-3 rounded-xl bg-zinc-100 text-zinc-900 font-medium hover:bg-zinc-200 transition">
                  Upgrade to Team
                </Link>
              ) : (
                <div className="block text-center w-full py-3 rounded-xl bg-zinc-50 text-zinc-400 font-medium border border-dashed border-zinc-200">
                  Coming soon
                </div>
              )}
            </div>
          </div>

          <p className="text-center text-sm text-zinc-500 mt-10">
            Need more? A one-time top-up pack is $9.90 for +400 AI chats, +100 voice notes and +100 confirmation texts — and it never expires until it&apos;s used.
          </p>
        </div>
      </section>

      <footer className="max-w-6xl mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row justify-between items-start gap-6 mb-6">
          <div className="text-zinc-400 text-sm">
            © {new Date().getFullYear()} Veloceia. All rights reserved. &quot;Veloceia&quot; is operated by Xinwei (Tongxiang) E-Commerce Co., Ltd.
          </div>
          <div className="flex gap-6 text-sm font-medium text-zinc-500">
            <a href="mailto:support@veloceia.com" className="hover:text-black transition">Contact: support@veloceia.com</a>
            <Link href="/affiliate" className="hover:text-black transition">Affiliate</Link>
            <Link href="/terms" className="hover:text-black transition">Terms of Service</Link>
            <Link href="/privacy" className="hover:text-black transition">Privacy Policy</Link>
          </div>
        </div>
        <div className="text-xs text-zinc-400 leading-relaxed border-t border-zinc-100 pt-6">
          Veloceia<br />
          No. 55 Xujiahuan, Jinniu Sector, Wuzhen,<br />
          Tongxiang, Zhejiang, China, 314501
        </div>
      </footer>
    </div>
  )
}

export default function Home() {
  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center bg-white"><div className="animate-pulse text-gray-400">Loading...</div></div>}>
      <HomeContent />
    </Suspense>
  )
}

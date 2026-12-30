'use client'
import { useState, useRef, useEffect, useMemo } from 'react'
import { supabase } from '@/lib/supabase-client'
import Link from 'next/link'

// Hard recording limit: 3 minutes. Elapsed time is measured with Date.now() so
// background-tab timer throttling can never drift the countdown.
const MAX_RECORD_SECONDS = 180
// Prominent warning once this many seconds (or fewer) remain.
const WARN_REMAINING_SECONDS = 30
// Minimum viable recording: shorter than 1s OR smaller than this many bytes is
// treated as empty and is never uploaded (protects quota from blank recordings).
const MIN_RECORD_MILLIS = 1000
const MIN_RECORD_BYTES = 2048

// Preferred MIME types, best-first. If none is supported we fall back to the
// browser default (new MediaRecorder(stream) with no options).
const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
]

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return ''
  for (const mime of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime
  }
  return ''
}

// Map the ACTUAL recorded MIME type to a file extension. Never hardcode webm:
// iPhone/Safari record audio/mp4, for example.
function extensionForMime(mimeType) {
  const mime = (mimeType || '').toLowerCase()
  if (mime.includes('mp4')) return 'mp4'
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3'
  if (mime.includes('aac')) return 'aac'
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('wav')) return 'wav'
  return 'webm'
}

function formatMMSS(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

// Merge service types token-by-token (split on '+'), dedupe case-insensitively,
// and rejoin with ' + ' so a new recognition never overwrites manual edits.
function mergeServiceTypes(existing, incoming) {
  const tokens = []
  const parts = [...String(existing || '').split('+'), ...String(incoming || '').split('+')]
  for (const raw of parts) {
    const token = raw.trim()
    if (!token) continue
    if (!tokens.some((t) => t.toLowerCase() === token.toLowerCase())) tokens.push(token)
  }
  return tokens.join(' + ')
}

// Append new draft text below existing draft text with a single newline.
function appendDraftText(existing, incoming) {
  const prev = (existing || '').trimEnd()
  const next = (incoming || '').trim()
  if (!prev) return next
  if (!next) return prev
  return `${prev}\n${next}`
}

export default function RecordPage() {
  const [recording, setRecording] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [statusTone, setStatusTone] = useState('neutral') // 'neutral' | 'success' | 'error'
  const [timeLeft, setTimeLeft] = useState(MAX_RECORD_SECONDS)

  const [clients, setClients] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedClientId, setSelectedClientId] = useState('')

  // Editable draft fields (populated by voice AI or typed manually)
  const [transcript, setTranscript] = useState('')
  const [serviceType, setServiceType] = useState('')
  const [formulaText, setFormulaText] = useState('')
  const [notes, setNotes] = useState('')
  const [detectedName, setDetectedName] = useState('')

  const mediaRecorderRef = useRef(null)
  const chunksRef = useRef([])
  const streamRef = useRef(null)
  const timerRef = useRef(null)
  const recordingStartedAtRef = useRef(0)
  const stoppedByLimitRef = useRef(false)
  const cancelledRef = useRef(false)
  const warnedRef = useRef(false)

  // Unmount cleanup: mark cancelled so a late onstop never uploads, clear the
  // countdown timer, stop the recorder and release every MediaStream track.
  useEffect(() => {
    return () => {
      cancelledRef.current = true
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop()
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: stylist } = await supabase.from('stylists').select('id').eq('auth_user_id', user.id).maybeSingle()
      if (!stylist) return
      const { data } = await supabase
        .from('clients')
        .select('id, name, phone_number')
        .eq('stylist_id', stylist.id)
        .order('created_at', { ascending: false })
        .limit(200)
      setClients(data || [])
    })()
  }, [])

  const filteredClients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const base = q
      ? clients.filter((c) => {
          const name = String(c.name || '').toLowerCase()
          const phone = String(c.phone_number || '').toLowerCase()
          return name.includes(q) || phone.includes(q)
        })
      : clients.slice(0, 30)

    if (selectedClientId && !base.some((c) => c.id === selectedClientId)) {
      const chosen = clients.find((c) => c.id === selectedClientId)
      if (chosen) return [chosen, ...base]
    }
    return base
  }, [clients, searchQuery, selectedClientId])

  const formatClientOption = (c) => {
    const name = c.name?.trim() || 'Unnamed'
    const phone = c.phone_number?.trim()
    return phone ? `${name} (${phone})` : name
  }

  const clearRecordingTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  const releaseStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }

  const startRecording = async () => {
    cancelledRef.current = false
    stoppedByLimitRef.current = false
    warnedRef.current = false

    // Feature detection first so unsupported browsers (e.g. old Safari on an
    // iPhone 8) get a clear message instead of an uncaught exception.
    if (!navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatusTone('error')
      setStatus('Voice recording is not supported in this browser. Please use a newer browser or type the details manually.')
      return
    }

    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (err) {
      setStatusTone('error')
      setStatus('Microphone access denied or unavailable.')
      return
    }
    streamRef.current = stream

    let recorder
    try {
      // Probe the best supported MIME type; fall back to the browser default.
      const mimeType = pickMimeType()
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop())
      if (streamRef.current === stream) streamRef.current = null
      setStatusTone('error')
      setStatus('Voice recording is not supported on this device.')
      return
    }

    chunksRef.current = []
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data)
    }
    recorder.onstop = () => {
      // Always release this recording's tracks first.
      stream.getTracks().forEach((t) => t.stop())
      if (streamRef.current === stream) streamRef.current = null
      // A newer recording already replaced this one — ignore this stale stop so
      // we never touch the new recording's state.
      if (mediaRecorderRef.current !== recorder) return
      clearRecordingTimer()
      // Cancelled recordings are discarded right here: no upload, no quota.
      if (cancelledRef.current) {
        cancelledRef.current = false
        chunksRef.current = []
        setProcessing(false)
        setStatusTone('neutral')
        setStatus('Recording cancelled — nothing was saved.')
        return
      }
      handleStop()
    }
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop())
      if (streamRef.current === stream) streamRef.current = null
      if (mediaRecorderRef.current !== recorder) return
      clearRecordingTimer()
      chunksRef.current = []
      setRecording(false)
      setStatusTone('error')
      setStatus('Recording error — please try again.')
    }

    mediaRecorderRef.current = recorder
    recordingStartedAtRef.current = Date.now()
    setTimeLeft(MAX_RECORD_SECONDS)
    recorder.start()
    setRecording(true)
    setStatusTone('neutral')
    setStatus('🎙️ Recording... speak the client name, service, color codes, developer & ratios.')

    // Countdown driven by Date.now() elapsed time, so background-tab throttling
    // cannot drift the timer. The interval only refreshes the display and
    // enforces the 3-minute limit.
    clearRecordingTimer()
    timerRef.current = setInterval(() => {
      const elapsedMs = Date.now() - recordingStartedAtRef.current
      const remaining = Math.max(0, MAX_RECORD_SECONDS - Math.floor(elapsedMs / 1000))
      setTimeLeft(remaining)

      if (remaining > 0 && remaining <= WARN_REMAINING_SECONDS && !warnedRef.current) {
        warnedRef.current = true
        setStatusTone('neutral')
        setStatus('⚠️ Only 30 seconds left — recording will stop automatically. Please finish your note.')
      }

      if (remaining <= 0) {
        clearRecordingTimer()
        stoppedByLimitRef.current = true
        const rec = mediaRecorderRef.current
        if (rec && rec.state !== 'inactive') rec.stop()
        setRecording(false)
      }
    }, 500)
  }

  const stopRecording = () => {
    clearRecordingTimer()
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setRecording(false)
  }

  const cancelRecording = () => {
    cancelledRef.current = true
    clearRecordingTimer()
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      // onstop sees cancelledRef.current and discards everything without upload.
      recorder.stop()
    } else {
      // Recorder already stopped — clean up synchronously.
      releaseStream()
      chunksRef.current = []
      cancelledRef.current = false
    }
    setRecording(false)
    setStatusTone('neutral')
    setStatus('Recording cancelled — nothing was saved.')
  }

  const handleStop = async () => {
    const limitNotice = stoppedByLimitRef.current
      ? '已达 3 分钟上限，已保留前段录音，可继续追加。'
      : ''
    stoppedByLimitRef.current = false
    clearRecordingTimer()

    const durationMs = recordingStartedAtRef.current ? Date.now() - recordingStartedAtRef.current : 0
    // Use the ACTUAL recorded MIME type (Safari records audio/mp4, Chrome
    // audio/webm) and its matching extension — never hardcode audio/webm.
    const mimeType = mediaRecorderRef.current?.mimeType || 'audio/webm'
    const blob = new Blob(chunksRef.current, { type: mimeType })

    // Minimum viable recording: under 1 second OR under 2 KB is treated as empty.
    // Skip the API entirely so a blank recording can never consume quota.
    if (durationMs < MIN_RECORD_MILLIS || blob.size < MIN_RECORD_BYTES) {
      chunksRef.current = []
      setStatusTone('error')
      setStatus('The recording is too short or empty — please record again.')
      return
    }

    setProcessing(true)
    setStatusTone('neutral')
    setStatus('🤖 Transcribing & extracting the note draft...')
    try {
      const formData = new FormData()
      formData.append('audio', blob, `recording.${extensionForMime(mimeType)}`)
      if (selectedClientId) formData.append('clientId', selectedClientId)

      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setStatusTone('error')
        setStatus('Please log in before recording.')
        return
      }
      const res = await fetch('/api/process-audio', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      })
      const data = await res.json()
      if (!res.ok || data.error) {
        setStatusTone('error')
        setStatus('Error: ' + (data.error || 'Failed to process audio'))
        return
      }

      const ext = data.extracted || {}
      setTranscript(data.transcript || '')
      setDetectedName(ext.customer_name || '')
      // Append-merge into existing drafts instead of overwriting manual edits:
      // service types are deduped and joined with ' + ', formula/notes are
      // appended with a newline. The Clear fields button remains for full reset.
      if (ext.service_type) {
        setServiceType((prev) => mergeServiceTypes(prev, ext.service_type))
      }
      if (ext.formula) {
        setFormulaText((prev) => appendDraftText(prev, ext.formula))
      }
      if (ext.notes) {
        setNotes((prev) => appendDraftText(prev, ext.notes))
      }
      if (!selectedClientId && data.matchedClientId) {
        setSelectedClientId(data.matchedClientId)
      }

      const reviewStatus = data.matchedClientId || selectedClientId
        ? 'Review and edit the details below, then click Save Note.'
        : '⚠️ AI could not auto-match a client. Please select a client below, review the details, and click Save Note.'
      setStatusTone('neutral')
      setStatus(limitNotice ? `${limitNotice} ${reviewStatus}` : reviewStatus)
    } catch (err) {
      setStatusTone('error')
      setStatus(limitNotice ? `${limitNotice} Network error while processing audio.` : 'Network error while processing audio.')
    } finally {
      setProcessing(false)
    }
  }

  const handleSaveFormula = async (e) => {
    e.preventDefault()
    if (!selectedClientId) {
      setStatusTone('error')
      setStatus('Please select a client before saving.')
      return
    }
    if (!formulaText.trim() && !notes.trim()) {
      setStatusTone('error')
      setStatus('Please enter the details or notes.')
      return
    }

    setSaving(true)
    setStatusTone('neutral')
    setStatus('Saving note...')
    try {
      const { error } = await supabase.from('formulas').insert({
        client_id: selectedClientId,
        service_type: serviceType.trim(),
        formula_text: formulaText.trim(),
        notes: notes.trim(),
      })
      if (error) {
        setStatusTone('error')
        setStatus('Save failed: ' + error.message)
        return
      }
      const savedClient = clients.find((c) => c.id === selectedClientId)
      setStatusTone('success')
      setStatus(`✅ Note saved to ${savedClient?.name || savedClient?.phone_number || 'client'}!`)
      setTranscript('')
      setDetectedName('')
      setServiceType('')
      setFormulaText('')
      setNotes('')
    } catch (err) {
      setStatusTone('error')
      setStatus('Network error while saving the note.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 px-6 py-10 flex flex-col items-center">
      <div className="w-full max-w-lg">
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="text-sm text-gray-500 hover:text-black">
            &larr; Back to Home
          </Link>
          <Link href="/clients" className="text-sm text-gray-600 hover:text-black underline">
            Client List &rarr;
          </Link>
        </div>

        <h1 className="text-2xl font-bold text-gray-900">Client Cut & Color Note</h1>
        <p className="text-sm text-gray-500 mt-1">
          Record a quick voice note to auto-fill, or type and edit the details directly before saving.
        </p>

        {/* Step 1: Client selector */}
        <div className="mt-6 rounded-2xl bg-white p-5 shadow-sm border border-gray-100 space-y-2.5">
          <label className="text-sm font-medium text-gray-700 block">
            1. Select client {detectedName && !selectedClientId ? `(AI heard: "${detectedName}")` : ''}
          </label>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name or phone number..."
            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
          />
          <select
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm"
          >
            <option value="">-- Choose a client (or let voice AI match) --</option>
            {filteredClients.map((c) => (
              <option key={c.id} value={c.id}>{formatClientOption(c)}</option>
            ))}
          </select>
          {!searchQuery.trim() && clients.length > 30 && (
            <p className="text-xs text-gray-400">
              Showing latest 30 clients. Search above to filter all {clients.length} clients.
            </p>
          )}
        </div>

        {/* Step 2: Optional Voice Input */}
        <div className="mt-4 rounded-2xl bg-white p-5 shadow-sm border border-gray-100 flex flex-col items-center">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-400 mb-3">
            2. Voice auto-fill (optional)
          </p>
          <button
            type="button"
            disabled={processing}
            onClick={recording ? stopRecording : startRecording}
            className={`flex h-28 w-28 items-center justify-center rounded-full text-base font-bold text-white shadow-lg transition-all duration-200 disabled:opacity-50 ${
              recording
                ? 'bg-red-500 animate-pulse scale-105 shadow-red-500/40'
                : 'bg-black hover:scale-105 hover:bg-gray-800'
            }`}
          >
            {recording ? 'Stop' : processing ? 'Working...' : 'Record'}
          </button>

          {recording && (
            <div className={`mt-3 text-sm font-semibold tabular-nums ${timeLeft <= WARN_REMAINING_SECONDS ? 'text-red-600' : 'text-gray-700'}`}>
              ⏱ {formatMMSS(timeLeft)}
              <span className="ml-1 text-xs font-medium">
                {timeLeft <= WARN_REMAINING_SECONDS ? '— auto-stop soon, please finish your note' : 'remaining'}
              </span>
            </div>
          )}

          {recording && (
            <button
              type="button"
              onClick={cancelRecording}
              className="mt-3 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-600 hover:bg-red-50"
            >
              Cancel recording
            </button>
          )}

          {transcript && (
            <div className="mt-4 w-full rounded-xl bg-gray-50 border border-gray-200 px-3.5 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 mb-1">
                Raw Voice Transcript (for reference)
              </div>
              <p className="text-xs text-gray-600 leading-relaxed">{transcript}</p>
            </div>
          )}
        </div>

        {/* Step 3: Review / Manual Write & Edit Form */}
        <form onSubmit={handleSaveFormula} className="mt-4 rounded-2xl bg-white p-5 shadow-sm border border-gray-100 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-800">3. Cut / Color Details (Editable)</h2>
            {(serviceType || formulaText || notes || transcript) && (
              <button
                type="button"
                onClick={() => {
                  setTranscript('')
                  setDetectedName('')
                  setServiceType('')
                  setFormulaText('')
                  setNotes('')
                  setStatus('')
                }}
                className="text-xs text-gray-400 hover:text-gray-700"
              >
                Clear fields
              </button>
            )}
          </div>

          {status && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                statusTone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : statusTone === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {status}
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-gray-600 mb-1 block">Service type</label>
            <input
              type="text"
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
              placeholder="e.g. Skin Fade + Beard, Haircut, Full Color, Balayage + Gloss"
              className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-gray-600 mb-1 block">Details (cut: guards, fade, length · color: formula, ratios, developer, time)</label>
            <textarea
              rows={3}
              value={formulaText}
              onChange={(e) => setFormulaText(e.target.value)}
              placeholder="e.g. Cut: skin fade, #1 sides, #3 top, line-up. Color: Roots 30g 6/77 + 30g 6% (20 Vol), 30 min"
              className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-gray-600 mb-1 block">Notes (optional)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Porous ends, applied Olaplex No.1, client liked ash tone"
              className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={saving || recording || processing}
            className="w-full rounded-xl bg-black py-3 text-sm font-semibold text-white hover:bg-gray-800 transition disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Note'}
          </button>
        </form>
      </div>
    </div>
  )
}

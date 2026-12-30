import { whisperClient, STT_MODEL } from '@/lib/whisper-client'
import { qwen, QWEN_MODEL } from '@/lib/qwen-client'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@supabase/supabase-js'
import { isQuotaExceeded, quotaReason, quotaMessage, consumeQuota, refundQuota } from '@/lib/quota'

// Backend hard file-size limit (bytes), checked BEFORE any quota is consumed so an
// oversized upload never costs the stylist a voice credit.
// NOTE: this is a raw byte-size limit only — it is NOT a 180-second audio-duration
// detection. If a hard audio *duration* cap is ever required server-side, it must be
// added separately (e.g. by parsing the audio container's duration metadata).
const MAX_AUDIO_BYTES = 15 * 1024 * 1024

export async function POST(req) {
  const supabaseAdmin = getSupabaseAdmin()

  const authHeader = req.headers.get('authorization')
  const token = authHeader?.replace('Bearer ', '')
  if (!token) {
    return Response.json({ error: 'Please log in first' }, { status: 401 })
  }

  const supabaseAuth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data: userData, error: authError } = await supabaseAuth.auth.getUser(token)
  if (authError || !userData?.user) {
    return Response.json({ error: 'Session expired, please log in again' }, { status: 401 })
  }

  const { data: stylist } = await supabaseAdmin
    .from('stylists').select('*').eq('auth_user_id', userData.user.id).maybeSingle()
  if (!stylist) {
    return Response.json({ error: 'Account not found' }, { status: 404 })
  }

  if (isQuotaExceeded(stylist, 'voice')) {
    return Response.json({ error: quotaMessage(quotaReason(stylist, 'voice'), 'voice') }, { status: 403 })
  }

  const formData = await req.formData()
  const audioFile = formData.get('audio')
  const clientId = formData.get('clientId') || null
  // Default to review-first mode so the stylist can inspect/edit the formula before saving.
  const autoSave = formData.get('autoSave') === 'true'
  if (!audioFile) {
    return Response.json({ error: 'No audio file received' }, { status: 400 })
  }

  // Hard size limit BEFORE consumeQuota: reject here and never deduct a credit.
  if (audioFile.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: 'Audio file is too large (max 15 MB).' }, { status: 413 })
  }

  // Tracks whether a voice credit was actually deducted, so every failure path can
  // refund exactly once and never twice.
  let quotaConsumed = false
  const spent = await consumeQuota(supabaseAdmin, stylist, 'voice')
  if (!spent.ok) {
    return Response.json({ error: quotaMessage(spent.reason, 'voice') }, { status: 403 })
  }
  quotaConsumed = true

  try {
    let priorFormulasContext = ''
    let preselectedClient = null
    if (clientId) {
      const { data: client } = await supabaseAdmin
        .from('clients')
        .select('id, name, formulas(formula_text, service_type, created_at)')
        .eq('id', clientId)
        .eq('stylist_id', stylist.id)
        .maybeSingle()
      if (client) {
        preselectedClient = client
        const recent = (client.formulas || [])
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, 3)
          .map(f => `${f.service_type || 'Formula'}: ${f.formula_text}`)
          .join(' | ')
        if (recent) {
          priorFormulasContext = `Selected client "${client.name || ''}" recent formulas for terminology reference: ${recent}`
        }
      }
    }

    const transcription = await whisperClient.audio.transcriptions.create({
      file: audioFile,
      model: STT_MODEL,
      prompt: [
        'Voice memo from a barber or hair stylist recording haircut details or hair color formulas.',
        'Cut terms: skin fade, low fade, mid fade, high fade, taper, scissor cut, buzz cut, crew cut, line-up, edge-up, beard trim, number one guard, #1, #2, #3, #4, grade 1, length on top, blend, texturize.',
        'Common terms and formats: 6/77, 7/1, 8/0, 9/16, 0/00, 7N, 8V, 09V, 09N, 10 volume, 20 volume, 30 volume, 40 volume,',
        '3%, 6%, 9%, 12% developer, 1:1, 1:1.5, 1:2 ratio, 30g, 45g, 60g, gloss, toner, root smudge, shadow root,',
        'highlights, babylights, balayage, bleach, lightener, Olaplex, K18, Shades EQ, Wella Koleston, L\'Oreal Majirel.',
        '染发配方, 双氧奶, 漂粉, 挑染, 补根, 调彩, 比例, 克.',
      ].join(' '),
    })
    const text = transcription.text

    // Empty / blank transcription: refund the credit (only if we actually consumed
    // one), then return 400 directly from here. Returning early keeps us OUT of the
    // catch block, so the credit can never be refunded twice.
    if (!text || !String(text).trim()) {
      if (quotaConsumed) {
        try {
          await refundQuota(supabaseAdmin, stylist, 'voice')
        } catch (refundErr) {
          console.error('quota refund after empty transcription failed:', refundErr)
        }
        quotaConsumed = false
      }
      return Response.json(
        { error: 'No speech detected in the recording — no quota was used. Please record again.' },
        { status: 400 }
      )
    }

    const completion = await qwen.chat.completions.create({
      model: QWEN_MODEL,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `You are a professional barbering and hairdressing assistant. Extract the details of a haircut OR a hair color service from a voice transcript and return JSON:
{"customer_name": "customer name", "service_type": "service type", "formula": "formula details", "notes": "notes"}
Rules:
- "formula" is the MAIN details box. For a color service put the formula there (colors, ratios, developer, times). For a haircut put the cut details there (clipper guard numbers, fade type and height, lengths, line-up, beard shaping). Never leave "formula" empty when such details were spoken.
- "notes" is only for preferences and remarks (for example "sensitive around the ears", "likes a natural hairline", "porous ends").
- Only extract information explicitly mentioned in the transcript; leave unmentioned fields as an empty string ""; do not invent details.
- Normalize obvious speech-to-text homophones in hairdressing terms (e.g., "number one guard" -> "#1 guard", "twenty volume" -> "20 Vol", "six percent" -> "6%", "one to one point five" -> "1:1.5", "thirty grams" -> "30g") while preserving the exact numbers spoken.
- Keep the original language (Chinese or English or mixed) used by the barber or stylist for the details and notes.
${priorFormulasContext ? `- ${priorFormulasContext}` : ''}`,
        },
        { role: 'user', content: text },
      ],
    })

    let extracted
    try {
      extracted = JSON.parse(completion.choices[0].message.content)
    } catch (e) {
      console.error('AI extraction parse failed:', e)
      extracted = { customer_name: '', service_type: '', formula: '', notes: text }
    }

    let resolvedClientId = preselectedClient?.id || null
    if (!resolvedClientId && extracted.customer_name) {
      const { data: match } = await supabaseAdmin
        .from('clients').select('id').eq('stylist_id', stylist.id)
        .ilike('name', extracted.customer_name.trim()).maybeSingle()
      if (match) resolvedClientId = match.id
    }

    let saved = false
    if (autoSave && resolvedClientId && (extracted.formula || extracted.notes)) {
      const { error } = await supabaseAdmin.from('formulas').insert({
        client_id: resolvedClientId,
        formula_text: extracted.formula,
        service_type: extracted.service_type,
        notes: extracted.notes,
      })
      saved = !error
    }

    return Response.json({
      transcript: text,
      extracted,
      matchedClientId: resolvedClientId,
      saved,
      needsClientLink: !resolvedClientId,
    })
  } catch (err) {
    console.error('process-audio failed:', err)
    if (quotaConsumed) {
      try {
        await refundQuota(supabaseAdmin, stylist, 'voice')
      } catch (refundErr) {
        console.error('quota refund failed:', refundErr)
      }
      quotaConsumed = false
    }
    return Response.json({ error: 'Could not process the recording — please try again.' }, { status: 500 })
  }
}

// lib/ai-reply.js
// Builds AI salon assistant system prompt and generates assistant replies using salon-wide concurrency & durations.

export function buildSalonCapacityPrompt(biz = {}) {
  const timeZone = biz?.timezone || 'America/New_York';
  const maxConcurrent = Math.max(1, Number(biz?.max_concurrent_bookings) || 1);
  const businessHoursText =
    biz?.business_hours?.text ||
    'Not specified — ask the customer to confirm exact opening hours with the salon.';
  const services =
    Array.isArray(biz?.services) && biz.services.length > 0
      ? biz.services
          .map((s) => {
            if (typeof s === 'string') return `${s} (~60min)`;
            const dur = Number(s?.duration_min) || 60;
            const priceText = s?.price !== null && s?.price !== undefined ? `$${s.price}` : 'Price varies';
            return `${s?.name || 'Service'}: ${priceText} (~${dur}min)`;
          })
          .join('; ')
      : 'Not configured yet';

  const capacityRule =
    maxConcurrent > 1
      ? `This salon can serve up to ${maxConcurrent} guests in overlapping time slots (for example across multiple stylists or overlapping services). Always account for each service's duration_min when checking whether a requested window overlaps with busy slots. Never promise a time until the server confirms capacity; if a time is full, suggest nearby open times or collect the request for owner review.`
      : `This salon serves 1 guest at a time. Always account for each service's duration_min when checking whether a requested window overlaps with busy slots. Never promise a time until the server confirms capacity; if a time is full, suggest nearby open times or collect the request for owner review.`;

  return {
    timeZone,
    maxConcurrent,
    businessHoursText,
    services,
    capacityRule,
    systemPrompt: [
      `You are a helpful booking assistant for ${biz?.business_name || 'the salon'}.`,
      `Timezone: ${timeZone}.`,
      `Business hours: ${businessHoursText}.`,
      `Services & durations: ${services}.`,
      `Max concurrent bookings salon-wide: ${maxConcurrent}.`,
      capacityRule,
    ].join('\n'),
  };
}

function buildFallbackReply({ biz, message, messages, text }) {
  const userText = String(
    text ??
      message ??
      (Array.isArray(messages) ? messages[messages.length - 1]?.content : '') ??
      ''
  ).trim();
  const info = buildSalonCapacityPrompt(biz);
  const salonName = biz?.business_name || 'our salon';

  if (!userText) {
    return `Hi! Welcome to ${salonName}. How can I help with your appointment today?`;
  }

  return (
    `Thanks for reaching out to ${salonName}! Here is what we currently have set up: ` +
    `Services: ${info.services}. ` +
    `Hours: ${info.businessHoursText} (${info.timeZone}). ` +
    `${info.capacityRule} ` +
    `If you share your preferred service, date, and time, I can help check availability or pass your request along.`
  );
}

/**
 * Generates an assistant reply for chat routes (/api/book/[stylistId]/chat and /api/demo-chat).
 * Supports calling with an options object or positional args.
 */
export async function generateAssistantReply(input = {}, secondArg) {
  const opts =
    input && typeof input === 'object' && !Array.isArray(input)
      ? input
      : {
          message: typeof input === 'string' ? input : '',
          ...(secondArg && typeof secondArg === 'object' ? secondArg : {}),
        };

  const biz = opts.biz || opts.businessSettings || opts.business || {};
  const promptInfo = buildSalonCapacityPrompt(biz);

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return buildFallbackReply({ ...opts, biz });
  }

  const history = Array.isArray(opts.messages)
    ? opts.messages
        .filter((m) => m && typeof m.content === 'string')
        .map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        }))
    : [];

  const latestMessage = String(opts.message ?? opts.text ?? '').trim();
  const chatMessages = [
    { role: 'system', content: promptInfo.systemPrompt },
    ...history,
    ...(latestMessage ? [{ role: 'user', content: latestMessage }] : []),
  ];

  if (chatMessages.length === 1) {
    chatMessages.push({ role: 'user', content: 'Hello' });
  }

  try {
    const model = opts.model || process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini';
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: chatMessages,
        temperature: 0.4,
      }),
    });

    if (!response.ok) {
      return buildFallbackReply({ ...opts, biz });
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim().length > 0) {
      return content.trim();
    }
    return buildFallbackReply({ ...opts, biz });
  } catch {
    return buildFallbackReply({ ...opts, biz });
  }
}

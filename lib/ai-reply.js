// lib/ai-reply.js
// Builds AI salon assistant system prompt incorporating salon-wide concurrency and service durations.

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

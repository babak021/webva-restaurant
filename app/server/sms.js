// SMS provider adapters. Add a provider = add one function here + its name to SMS_PROVIDERS. Only sms.ir is implemented.
const ADAPTERS = {
  smsir: async ({ fetch, apiKey, line, mobiles, text }) => {
    const res = await fetch('https://api.sms.ir/v1/send/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ lineNumber: Number(line), messageText: text, mobiles }),
      signal: AbortSignal.timeout(15000),
    });
    let j = null;
    try { j = await res.json(); } catch {}
    if (!res.ok || j?.status !== 1) throw new Error(`smsir:${res.status}:${j?.message ?? 'error'}`);
    const ids = j.data?.messageIds ?? [];
    // per sms.ir docs: id>0 queued, 0 = blacklisted, null = invalid number / too long
    return mobiles.map((mobile, i) => (ids[i] > 0 ? { mobile, ok: true, ref: String(ids[i]) } : { mobile, ok: false, error: ids[i] === 0 ? 'blacklisted' : 'invalid' }));
  },
};
module.exports = { ADAPTERS, SMS_PROVIDERS: Object.keys(ADAPTERS) };

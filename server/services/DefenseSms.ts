import { normalizeSmsPhone } from '../sms';

const iprogApi = 'https://www.iprogsms.com/api/v1';
export const demoSmsTables = {
  state: 'sms_demo_state', incidents: 'sms_demo_incidents', notifications: 'sms_demo_notifications'
} as const;

export function approvedDemoNumber(env = process.env) {
  const phone = normalizeSmsPhone(env.IPROG_SMS_DEMO_PHONE ?? '');
  return /^639\d{9}$/.test(phone) ? phone : null;
}

export type SmsDemo = { phone: string; deviceId: number; fishpenId: number; startsAt: number; endsAt: number };

export function configuredSmsDemo(env = process.env): SmsDemo | null {
  if (env.IPROG_SMS_DEMO_ENABLED !== 'true') return null;
  const phone = approvedDemoNumber(env);
  const positiveId = (value = '') => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const timestamp = (value = '') => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ? Date.parse(value) : NaN;
  const deviceId = positiveId(env.IPROG_SMS_DEMO_DEVICE_ID);
  const fishpenId = positiveId(env.IPROG_SMS_DEMO_FISHPEN_ID);
  const startsAt = timestamp(env.IPROG_SMS_DEMO_FROM_UTC);
  const endsAt = timestamp(env.IPROG_SMS_DEMO_UNTIL_UTC);
  if (!phone || !deviceId || !fishpenId || !(endsAt > startsAt) || endsAt - startsAt > 8 * 3_600_000) return null;
  return { phone, deviceId, fishpenId, startsAt, endsAt };
}

export function smsDemoIsActive(demo: SmsDemo, now = Date.now()) {
  return now >= demo.startsAt && now < demo.endsAt;
}

export function defenseSmsProvider(request: typeof fetch = fetch) {
  return {
    async credits(token: string) {
      const url = new URL(`${iprogApi}/account/sms_credits`);
      url.searchParams.set('api_token', token);
      try {
        const response = await request(url, {
          headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8000)
        });
        const payload = await response.json();
        const value = payload?.data?.load_balance;
        const balance = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
        return response.ok && payload.status === 'success' && Number.isFinite(balance) && balance >= 0 ? balance : null;
      } catch { return null; }
    },
    async send(token: string, phone: string, message: string, provider: string | undefined) {
      try {
        const response = await request(`${iprogApi}/sms_messages`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
          signal: AbortSignal.timeout(10000), body: JSON.stringify({
            api_token: token, phone_number: phone, message,
            ...(/^[0-2]$/.test(provider ?? '') ? { sms_provider: Number(provider) } : {})
          })
        });
        const payload = await response.json().catch(() => null);
        if (response.ok && (payload?.status === 200 || payload?.status === 'success')) return 'accepted';
        return response.status >= 500 || !payload?.status ? 'unknown' : 'rejected';
      } catch { return 'unknown'; }
    }
  };
}

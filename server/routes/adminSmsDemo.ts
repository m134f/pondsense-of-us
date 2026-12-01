import { Router } from 'express';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { requireRole, type AuthRequest } from '../auth';
import { allowAttempt } from '../loginRate';
import { isTrustedJsonRequest } from '../trustedOrigin';
import { approvedDemoNumber, configuredSmsDemo, defenseSmsProvider, demoSmsTables, smsDemoIsActive } from '../services/DefenseSms';
import { waterSmsPolicy } from '../services/FishpenSms';

export function adminSmsDemoRouter(db: Pool | null, shared: boolean, provider = defenseSmsProvider(), env = process.env) {
  const router = Router();
  const path = '/admin/sms-demo';
  router.use(path, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, requireRole('admin', db));
  const token = () => env.IPROG_SMS_API_TOKEN?.trim();

  router.get(path, async (_req, res) => {
    const demo = configuredSmsDemo(env);
    const productionReviewed = waterSmsPolicy().reviewed;
    const [[schema]] = await db!.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS tablesFound FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?)',
      [demoSmsTables.state, demoSmsTables.incidents, demoSmsTables.notifications]
    );
    const storageReady = Number(schema.tablesFound) === 3;
    const [recent] = storageReady && demo ? await db!.query<RowDataPacket[]>(
      `SELECT status, critical_keys AS parameters, provider_response AS result, kind
       FROM ${demoSmsTables.notifications} WHERE device_id = ? AND fishpen_id = ? AND recipient_phone = ?
       AND measured_at >= ? AND measured_at < ? ORDER BY id DESC LIMIT 1`,
      [demo.deviceId, demo.fishpenId, demo.phone, new Date(demo.startsAt), new Date(demo.endsAt)]
    ) : [[]];
    res.json({
      enabled: env.IPROG_SMS_DEMO_ENABLED === 'true', configured: Boolean(token()), storageReady, shared, productionReviewed,
      active: Boolean(shared && storageReady && demo && token() && !productionReviewed && smsDemoIsActive(demo)),
      recipientEnding: approvedDemoNumber(env)?.slice(-4) ?? null,
      scope: demo ? { deviceId: demo.deviceId, fishpenId: demo.fishpenId, startsAt: demo.startsAt, endsAt: demo.endsAt } : null,
      latest: recent[0] ?? null
    });
  });

  router.post(`${path}/credits`, async (req: AuthRequest, res) => {
    if (!isTrustedJsonRequest(req)) return res.status(403).json({ message: 'Untrusted request origin.' });
    const secret = token();
    if (!secret || !db || !req.auth) return res.status(503).json({ message: 'iProgSMS is not configured.' });
    if (!await allowAttempt(db, 'sms-test:credits', String(req.auth.sub), 6)) {
      return res.status(429).set('Retry-After', '300').json({ message: 'Too many credit checks. Try again in five minutes.' });
    }
    const balance = await provider.credits(secret);
    if (balance === null) return res.status(502).json({ message: 'Could not verify iProgSMS connectivity or balance.' });
    res.json({ balance });
  });

  return router;
}

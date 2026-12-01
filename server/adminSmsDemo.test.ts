import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import type { Pool } from 'mysql2/promise';
import { createAuthSession } from './auth';
import { adminSmsDemoRouter } from './routes/adminSmsDemo';
import { configuredSmsDemo, defenseSmsProvider, smsDemoIsActive } from './services/DefenseSms';

test('demo scope requires one valid phone, hardware assignment and an expiring UTC window', () => {
  const env = {
    IPROG_SMS_DEMO_ENABLED: 'true', IPROG_SMS_DEMO_PHONE: '+639123456789',
    IPROG_SMS_DEMO_DEVICE_ID: '63', IPROG_SMS_DEMO_FISHPEN_ID: '5',
    IPROG_SMS_DEMO_FROM_UTC: '2026-11-30T01:00:00Z', IPROG_SMS_DEMO_UNTIL_UTC: '2026-11-30T04:00:00Z'
  };
  const demo = configuredSmsDemo(env)!;
  assert.equal(demo.phone, '639123456789');
  assert.equal(smsDemoIsActive(demo, demo.startsAt - 1), false);
  assert.equal(smsDemoIsActive(demo, demo.startsAt), true);
  assert.equal(smsDemoIsActive(demo, demo.endsAt), false);
  for (const invalid of [{ IPROG_SMS_DEMO_ENABLED: 'false' }, { IPROG_SMS_DEMO_FISHPEN_ID: '' },
    { IPROG_SMS_DEMO_PHONE: 'invalid' }, { IPROG_SMS_DEMO_UNTIL_UTC: '2026-11-30T10:00:00Z' }]) {
    assert.equal(configuredSmsDemo({ ...env, ...invalid }), null);
  }
});

test('signed-in admin can check credits with no send route, and the server never returns the token', async () => {
  const env = { IPROG_SMS_API_TOKEN: 'fixture-not-a-provider-token' };
  const query = async (sql: string) => {
    if (sql.includes('FROM users')) return [[{ id: 1 }]];
    if (sql.includes('FROM admin_security')) return [[{ admin_id: 1, enforced: true }]];
    if (sql.includes('FROM admin_credentials')) return [[{ id: 9 }]];
    if (sql.includes('information_schema.TABLES')) return [[{ tablesFound: 0 }]];
    if (sql.startsWith('SELECT attempts FROM admin_auth_rate')) return [[{ attempts: 1 }]];
    if (sql.includes('admin_auth_rate')) return [[]];
    throw new Error('Unexpected database access');
  };
  const db = { query, execute: query } as unknown as Pool;
  let checks = 0;
  const provider = defenseSmsProvider(async (input, init) => {
    checks++;
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://www.iprogsms.com/api/v1/account/sms_credits');
    assert.equal(url.searchParams.get('api_token'), env.IPROG_SMS_API_TOKEN);
    assert.equal(init?.redirect, 'error');
    return Response.json({ status: 'success', message: env.IPROG_SMS_API_TOKEN, data: { load_balance: '2' } });
  });
  const app = express().use(express.json());
  app.get('/fixture/:role', (req, res) => {
    const role = req.params.role === 'admin' ? 'admin' : 'farmer';
    createAuthSession(res, 1, role, 0, role === 'admin' ? 9 : undefined);
    res.sendStatus(200);
  });
  app.use('/api', adminSmsDemoRouter(db, true, provider, env));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const cookie = async (role: string) => (await fetch(`${base}/fixture/${role}`)).headers.get('set-cookie')!.split(';')[0];
  const get = (session = '') => fetch(`${base}/api/admin/sms-demo`, { headers: { Cookie: session } });
  const credit = (session: string, origin = 'http://localhost:5173') => fetch(`${base}/api/admin/sms-demo/credits`, {
    method: 'POST', headers: { Cookie: session, Origin: origin, 'Content-Type': 'application/json' }, body: '{}'
  });
  try {
    assert.equal((await get()).status, 401);
    assert.equal((await credit(await cookie('farmer'))).status, 403);
    const admin = await cookie('admin');
    assert.equal((await credit(admin, 'https://foreign.example')).status, 403);
    const status = await get(admin);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    const data = await status.json();
    assert.equal(data.active, false);
    assert.equal(data.configured, true);
    assert.equal(data.recipientEnding, null);
    assert.doesNotMatch(JSON.stringify(data), /fixture-not-a-provider-token/);
    assert.deepEqual(await (await credit(admin)).json(), { balance: 2 });
    assert.equal(checks, 1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

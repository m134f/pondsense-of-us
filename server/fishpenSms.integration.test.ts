import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mysql from 'mysql2/promise';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { migrateFishpenSms } from './migrations/fishpenSms';
import { migrateOwnerFishpen } from './migrations/ownerFishpen';
import { queueWaterSms, drainWaterSms, sensorSmsMeasurements } from './services/FishpenSms';
import { drainIncidentSms, queueIncidentSms } from './services/IncidentSms';
import { fishpenSmsRouter } from './routes/fishpenSms';
import { createAuthSession } from './auth';

// Local isolated database only. No .env import and every SMS call uses the injected fake sender.
test('fishpen SMS database and HTTP integration', { skip: process.env.RUN_SMS_DB_TESTS !== '1', timeout: 60000 }, async t => {
  process.env.IPROG_SMS_API_TOKEN = '';
  process.env.WATER_SMS_THRESHOLDS_REVIEWED = 'true';
  process.env.WATER_SMS_RULES_REFERENCE = 'Test fixture only - not a real scientific validation';
  const database = `pondsense_sms_test_${Date.now()}`;
  const root = mysql.createPool({ host: '127.0.0.1', port: 3307, user: 'root', password: '' });
  const [[instance]] = await root.query<RowDataPacket[]>('SELECT @@datadir AS dir');
  assert.match(String(instance.dir).replaceAll('\\', '/'), /\/pondsense-admin-report-test-[^/]+\/?$/i);
  await root.query(`CREATE DATABASE ${database}`);
  const db = mysql.createPool({ host: '127.0.0.1', port: 3307, user: 'root', password: '', database, timezone: 'local' });
  await db.query("CREATE TABLE users(id INT PRIMARY KEY, phone VARCHAR(20), role VARCHAR(10), account_status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE')");
  await db.query("INSERT INTO users (id, phone, role) VALUES (1,'+639111111111','farmer'),(2,'+639222222222','farmer'),(3,'+639333333333','admin')");
  await db.query('CREATE TABLE admin_security (id INT PRIMARY KEY, admin_id INT, enforced BOOLEAN)');
  await db.query('INSERT INTO admin_security VALUES (1, 3, TRUE)');
  await db.query('CREATE TABLE admin_credentials (id INT PRIMARY KEY, admin_id INT, revoked_at DATETIME NULL)');
  await db.query('INSERT INTO admin_credentials VALUES (7, 3, NULL), (8, 3, UTC_TIMESTAMP())');
  await db.query('CREATE TABLE admin_audit_logs (admin_id INT, action VARCHAR(100), details TEXT)');
  await db.query('CREATE TABLE sensor_devices(id INT PRIMARY KEY, owner_user_id INT, device_name VARCHAR(100), is_active BOOLEAN DEFAULT TRUE)');
  await db.query("INSERT INTO sensor_devices(id,owner_user_id,device_name) VALUES (1,1,'Cuyab A'),(2,2,'Cuyab B')");
  await migrateFishpenSms(db);
  // The legacy attribution check uses the production SMS worker after the shared-hardware migration.
  await db.query('ALTER TABLE sms_critical_state ADD COLUMN assignment_id CHAR(36) NULL');
  await db.query('ALTER TABLE sms_critical_notifications ADD COLUMN assignment_id CHAR(36) NULL');
  await db.query('CREATE TABLE harvest_batches(id INT PRIMARY KEY)');
  await migrateOwnerFishpen(db);
  const app = express(); app.use(express.json()); app.use('/api', fishpenSmsRouter(db));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;
  const cookie = (owner: number, credential?: number) => {
    let value = '';
    createAuthSession({ cookie: (name: string, token: string) => { value = `${name}=${token}`; } } as never, owner, owner === 3 ? 'admin' : 'farmer', 0, credential);
    return value;
  };
  const request = async (path: string, owner: number, method = 'GET', body?: object, credential?: number, origin = 'http://localhost:5173') => {
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Origin: origin, ...(owner ? { Cookie: cookie(owner, credential) } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const calls: Array<{ phone: string; message: string }> = [];
  const sender = async (phone: string, message: string) => { calls.push({ phone, message }); return { configured: true, ok: true, message: 'Mock accepted, not delivered', messageId: 'mock-only' }; };
  const rows = async (query: string) => (await db.query<RowDataPacket[]>(query))[0];
  const newPen = async (caretaker: string | null = null, owner = 1) => {
    const [result] = await db.execute<ResultSetHeader>('INSERT INTO sms_fishpens(owner_user_id,name,caretaker_phone,caretaker_enabled) VALUES (?,?,?,?)', [owner, `Test fishpen ${calls.length}`, caretaker, Boolean(caretaker)]);
    return result.insertId;
  };
  const queue = (pen: number, value = 34, owner = 1, offset = 0) => queueWaterSms(db, { owner, fishpenId: pen, sourceId: 1, sourceKind: 'test', measurements: sensorSmsMeasurements({ temperature: value }, { sampledAt: new Date(Date.now() + offset).toISOString(), verifiedParameters: ['temperature'] }) });
  try {
    await t.test('migration preserves owner-only defaults and existing settings', async () => {
      assert.equal((await rows('SELECT * FROM sms_fishpens')).length, 2);
      await db.query("UPDATE sms_fishpens SET caretaker_phone = '+639444444444', caretaker_enabled = 1 WHERE device_id = 1");
      await migrateFishpenSms(db); await migrateFishpenSms(db);
      const pens = await rows('SELECT * FROM sms_fishpens ORDER BY id');
      assert.equal(pens.length, 2); assert.equal(pens[0].caretaker_enabled, 1); assert.equal(pens[1].owner_enabled, 1);
    });
    await t.test('owner-only and missing caretaker: one accepted attempt', async () => {
      const pen = await newPen(); await queue(pen); await drainWaterSms(db, sender, true);
      assert.equal(calls.length, 1); assert.equal(calls[0].phone, '+639111111111'); assert.match(calls[0].message, /Temp: 34 C/);
      assert.equal((await rows(`SELECT status FROM sms_water_attempts WHERE fishpen_id=${pen}`))[0].status, 'accepted');
    });
    await t.test('both recipients get the same warning with separate status', async () => {
      const pen = await newPen('+639444444444'); const start = calls.length;
      await queue(pen); await drainWaterSms(db, sender, true);
      assert.equal(calls.length - start, 2); assert.equal(calls[start].message, calls[start + 1].message);
      assert.deepEqual((await rows(`SELECT recipient_type FROM sms_water_attempts WHERE fishpen_id=${pen} ORDER BY id`)).map(r => r.recipient_type), ['owner', 'caretaker']);
    });
    await t.test('disabled owner, invalid caretaker, recipient disabled while queued', async () => {
      const pen = await newPen('+639444444444'); await db.query(`UPDATE sms_fishpens SET owner_enabled=0 WHERE id=${pen}`);
      const start = calls.length; await queue(pen); await drainWaterSms(db, sender, true); assert.equal(calls.length - start, 1); assert.equal(calls.at(-1)!.phone, '+639444444444');
      const invalid = await newPen('invalid'); await queue(invalid); await db.query(`UPDATE sms_fishpens SET owner_enabled=0 WHERE id=${invalid}`);
      await drainWaterSms(db, sender, true); assert.equal(calls.length - start, 1);
      assert.equal((await rows(`SELECT status FROM sms_water_attempts WHERE fishpen_id=${invalid}`))[0].status, 'cancelled');
    });
    await t.test('concurrent duplicates are sent only once; repeated readings stay suppressed', async () => {
      const pen = await newPen(); const start = calls.length;
      await Promise.all([queue(pen), queue(pen)]);
      await Promise.all([drainWaterSms(db, sender, true), drainWaterSms(db, sender, true)]);
      await db.query(`UPDATE sms_water_attempts SET created_at=DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE fishpen_id=${pen}`);
      await queue(pen, 35, 1, 100); await drainWaterSms(db, sender, true);
      assert.equal(calls.length - start, 1);
    });
    await t.test('severity escalation is allowed; recovery and a new episode work after cooldown', async () => {
      const pen = await newPen(); const start = calls.length;
      const ph = (value: number, offset: number) => queueWaterSms(db, { owner: 1, fishpenId: pen, sourceId: 2, sourceKind: 'test', measurements: sensorSmsMeasurements({ ph: value }, { sampledAt: new Date(Date.now() + offset).toISOString(), verifiedParameters: ['ph'] }) });
      await ph(8.8, 0); await drainWaterSms(db, sender, true);
      await ph(9.5, 100); await drainWaterSms(db, sender, true); assert.equal(calls.length - start, 2);
      await ph(7, 200);
      await db.query(`UPDATE sms_water_attempts SET created_at=DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE fishpen_id=${pen}`);
      await ph(8.8, 300); await drainWaterSms(db, sender, true); assert.equal(calls.length - start, 3);
    });
    await t.test('provider failure and ambiguous timeout never retry automatically', async () => {
      const pen = await newPen('+639444444444'); let attempts = 0;
      await queue(pen);
      await drainWaterSms(db, async () => { attempts++; return { configured: true, ok: false, uncertain: attempts === 2, message: 'Mock provider failure' }; }, true);
      await queue(pen, 35, 1, 100); await drainWaterSms(db, sender, true);
      assert.equal(attempts, 2); assert.deepEqual((await rows(`SELECT status FROM sms_water_attempts WHERE fishpen_id=${pen} ORDER BY id`)).map(r => r.status), ['failed', 'unknown']);
    });
    await t.test('stale, default, missing and uncalibrated measurements cannot queue', async () => {
      const pen = await newPen();
      for (const body of [{}, { sampledAt: new Date(Date.now() - 60000).toISOString(), verifiedParameters: ['temperature'] }, { sampledAt: new Date().toISOString(), verifiedParameters: [] }]) {
        await queueWaterSms(db, { owner: 1, fishpenId: pen, sourceId: 3, sourceKind: 'test', measurements: sensorSmsMeasurements({ temperature: 34 }, body) });
      }
      assert.equal((await rows(`SELECT * FROM sms_water_attempts WHERE fishpen_id=${pen}`)).length, 0);
      await queue(pen); await db.query(`UPDATE sms_water_attempts SET measured_at=DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE fishpen_id=${pen}`);
      const start = calls.length; await drainWaterSms(db, sender, true); assert.equal(calls.length, start);
    });
    await t.test('only authorized admin devices edit recipients; farmers get masked, scoped data and saving sends no SMS', async () => {
      const start = calls.length;
      const before = (await rows('SELECT COUNT(*) AS total FROM sms_water_attempts'))[0].total;
      const ownerResult = await request('/fishpen-sms', 1);
      const foreignResult = await request('/fishpen-sms', 2);
      assert.equal(ownerResult.status, 200, JSON.stringify(ownerResult.data));
      assert.equal(foreignResult.status, 200, JSON.stringify(foreignResult.data));
      const pens = ownerResult.data.fishpens;
      const foreign = foreignResult.data.fishpens[0].id;
      const path = '/admin/owners/1/sms-recipients';
      const body = { fishpenId: pens[0].id, ownerAlertPhone: null, caretakerPhone: '09987654321', caretakerEnabled: true, consentConfirmed: true };
      assert.equal(pens.length, 1);
      assert.equal((await request('/fishpen-sms', 0)).status, 401);
      assert.equal((await request('/fishpen-sms', 3)).status, 403);
      assert.equal((await request(`/fishpen-sms/${foreign}`, 1, 'PUT', body)).status, 403);
      assert.equal((await request(`/fishpen-sms/${pens[0].id}`, 1, 'PUT', body)).status, 403);
      assert.equal((await request(path, 0)).status, 401);
      assert.equal((await request(path, 1)).status, 403);
      assert.equal((await request(path, 3)).status, 403);
      assert.equal((await request(path, 3, 'PUT', body, 8)).status, 403);
      assert.equal((await request(path, 3, 'PUT', body, 7, 'https://unconfigured.example')).status, 403);
      assert.equal((await request(path, 3, 'PUT', { ...body, fishpenId: foreign }, 7)).status, 409);
      assert.equal((await request(path, 3, 'PUT', { ...body, caretakerPhone: '123' }, 7)).status, 400);
      assert.equal((await request(path, 3, 'PUT', { ...body, ownerAlertPhone: '123' }, 7)).status, 400);
      assert.equal((await request(path, 3, 'PUT', { ...body, consentConfirmed: false }, 7)).status, 400);
      assert.equal((await request(path, 3, 'PUT', body, 7)).status, 200);
      assert.equal((await request(path, 3, 'PUT', { ...body, consentConfirmed: false }, 7)).status, 200);
      assert.equal((await request(path, 3, 'GET', undefined, 7)).data.fishpen.caretakerPhone, '+639987654321');
      assert.equal((await request('/fishpen-sms', 1)).data.fishpens[0].caretaker_phone, '**** 4321');
      assert.equal((await request('/fishpen-sms', 1)).data.fishpens[0].caretaker_enabled, false);
      assert.equal((await request('/fishpen-sms', 2)).data.fishpens[0].caretaker_phone, null);
      assert.equal((await request(path, 3, 'PUT', { ...body, caretakerPhone: '0911-111-1111', consentConfirmed: false }, 7)).data.fishpen.caretakerEnabled, false);
      assert.equal((await request('/fishpen-sms', 1)).data.fishpens[0].owner_enabled, true);
      const audit = await rows('SELECT * FROM admin_audit_logs');
      assert.equal(audit.length, 2);
      assert.ok(audit.every(row => row.admin_id === 3 && !/987654321|0911/.test(row.details)));
      assert.equal((await rows('SELECT COUNT(*) AS total FROM sms_water_attempts'))[0].total, before);
      assert.equal(calls.length, start);
      assert.equal((await request('/admin/water-sms', 1)).status, 403);
      const waterHistory = await request('/admin/water-sms', 3);
      assert.equal(waterHistory.status, 200);
      assert.ok(waterHistory.data.logs.length > 0);
      assert.ok(waterHistory.data.logs.every((row: { owner_user_id: number }) => row.owner_user_id === 1));
    });
    await t.test('simultaneous confirmed pH and DO notify only the assigned farmer', async t => {
      await db.query("UPDATE sms_fishpens SET caretaker_phone = '+639555555555', caretaker_enabled = 1 WHERE device_id = 2");
      const start = calls.length;
      const now = Date.now();
      const submit = (sourceId: number, sampledAt: number) => queueIncidentSms(db, {
        owner: 2, deviceId: 2, sourceId, sourceKind: 'telemetry',
        measurements: sensorSmsMeasurements({ ph: 5.8, dissolvedOxygen: 2.4, temperature: 33, turbidity: 150 }, {
          sampledAt: new Date(sampledAt).toISOString(), verifiedParameters: ['ph', 'dissolvedOxygen', 'temperature', 'turbidity'], probeSubmerged: true
        })
      }, now);
      await submit(201, now - 2_000);
      await drainIncidentSms(db, sender, true);
      assert.equal(calls.length, start);

      await submit(202, now - 1_000);
      await submit(202, now - 1_000);
      await submit(203, now);
      await drainIncidentSms(db, sender, true);
      const stamp = new Date(now).toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour12: false });
      const message = `Cuyab's Bay Pen ALERT: Kritikal\nFishpen: Cuyab B\npH: 5.8; DO: 2.4 mg/L\n${stamp} PHT\nSuriin ang isda at tubig. Sukatin ulit.`;
      assert.deepEqual(calls.slice(start), [{ phone: '+639222222222', message }]);
      assert.match(message, /^[A-Za-z0-9 :.,;/'\n]+$/);
      assert.ok(message.length <= 160);
      const notifications = await rows('SELECT incident_id, kind, critical_keys, status FROM sms_critical_notifications WHERE owner_user_id = 2 ORDER BY id');
      assert.equal(new Set(notifications.map(row => row.incident_id)).size, 1);
      assert.deepEqual(notifications.map(row => [row.kind, row.critical_keys, row.status]),
         [['initial', 'ph,dissolvedOxygen', 'accepted']]);
      await submit(204, now + 1);
      await drainIncidentSms(db, sender, true);
      assert.equal(calls.length, start + 1);

      await db.query('UPDATE sms_critical_notifications SET created_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 7 HOUR) WHERE owner_user_id = 2');
      await submit(205, now + 2);
      await submit(206, now + 3);
      await drainIncidentSms(db, sender, true);
      const reminderStamp = new Date(now + 3).toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour12: false });
      const reminder = message.replace(' ALERT:', ' REMINDER:').replace(stamp, reminderStamp);
      assert.deepEqual(calls.slice(start + 1), [{ phone: '+639222222222', message: reminder }]);
      t.diagnostic(JSON.stringify({ message, characters: message.length, estimatedSegments: 1 }));
    });
    await t.test('Critical alerts honor the owner override and cancel a previously queued caretaker job', async () => {
      const path = '/admin/owners/1/sms-recipients';
      await db.query("UPDATE sms_fishpens SET caretaker_phone = '+639987654321', caretaker_enabled = TRUE WHERE device_id = 1");
      const { fishpen } = (await request(path, 3, 'GET', undefined, 7)).data;
      const override = await request(path, 3, 'PUT', { fishpenId: fishpen.id, ownerAlertPhone: '0914 444 4444' }, 7);
      assert.equal(override.status, 200);
      assert.equal(override.data.fishpen.caretakerPhone, fishpen.caretakerPhone);
      assert.equal(override.data.fishpen.caretakerEnabled, fishpen.caretakerEnabled);
      const start = calls.length;
      const now = Date.now();
      const ownerPhone = '+639144444444', caretakerPhone = '+639987654321';
      for (const [phone, hoursAgo] of [[ownerPhone, 25], [caretakerPhone, 1]] as const) {
        const timestamp = new Date(now - hoursAgo * 3_600_000).toISOString().slice(0, 23).replace('T', ' ');
        await db.query(`INSERT INTO sms_critical_notifications
          (incident_id, fishpen_id, owner_user_id, device_id, fishpen_name, recipient_type, recipient_phone,
           kind, critical_keys, source_kind, source_id, measured_at, message, status, created_at) VALUES ?`,
          [[201, 202, 203].map(id => [id, fishpen.id, 1, 1, fishpen.name, 'owner', phone,
            'initial', 'ph', 'telemetry', id, timestamp, 'Fixture only', 'accepted', timestamp])]);
      }
      for (const [sourceId, offset] of [[101, 2000], [102, 1000]]) {
        await queueIncidentSms(db, { owner: 1, deviceId: 1, sourceId, sourceKind: 'telemetry',
          measurements: sensorSmsMeasurements({ ph: 5 }, { sampledAt: new Date(now - offset).toISOString(), verifiedParameters: ['ph'] }) });
      }
      await db.execute(`INSERT INTO sms_critical_notifications
        (incident_id, fishpen_id, owner_user_id, device_id, fishpen_name, recipient_type, recipient_phone,
         kind, critical_keys, source_kind, source_id, measured_at, message, status, created_at)
        SELECT incident_id, fishpen_id, owner_user_id, device_id, fishpen_name, 'caretaker', ?,
         kind, critical_keys, source_kind, 103, measured_at, message, 'pending', created_at
        FROM sms_critical_notifications WHERE owner_user_id = 1 AND source_id = 102 AND status = 'pending'`, [caretakerPhone]);
      assert.equal((await rows("SELECT status FROM sms_critical_notifications WHERE source_id = 103 AND recipient_type = 'caretaker'"))[0].status, 'pending');
      await drainIncidentSms(db, sender, true);
      assert.deepEqual(calls.slice(start).map(call => call.phone), [ownerPhone]);
      assert.equal((await rows("SELECT status FROM sms_critical_notifications WHERE source_id = 103 AND recipient_type = 'caretaker'"))[0].status, 'cancelled');
      assert.equal((await rows('SELECT phone FROM users WHERE id=1'))[0].phone, '+639111111111');
      assert.equal((await rows('SELECT owner_user_id FROM sensor_devices WHERE id=1'))[0].owner_user_id, 1);
    });
    await t.test('a later confirmed Critical parameter obeys the update cooldown and rolling cap per recipient', async () => {
      const start = calls.length;
      const ownerPhone = '+639144444444', caretakerPhone = '+639987654321';
      const [[state]] = await db.query<RowDataPacket[]>(`SELECT incident_id, fishpen_id,
        DATE_FORMAT(last_sampled_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS sampled_iso FROM sms_critical_state WHERE owner_user_id = 1`);
      const previousSample = Date.parse(state.sampled_iso);
      const now = Math.max(Date.now(), previousSample + 5_000);
      const submit = (id: number, offset: number) => queueIncidentSms(db, {
        owner: 1, deviceId: 1, sourceId: id, sourceKind: 'telemetry',
        measurements: sensorSmsMeasurements({ ph: 5, dissolvedOxygen: 2.4 }, {
          sampledAt: new Date(previousSample + offset).toISOString(), verifiedParameters: ['ph', 'dissolvedOxygen']
        })
      }, now);
      const priorUpdates = [[401, ownerPhone, 10], [402, caretakerPhone, 31], [403, caretakerPhone, 120]] as const;
      await db.query(`INSERT INTO sms_critical_notifications
        (incident_id, fishpen_id, owner_user_id, device_id, fishpen_name, recipient_type, recipient_phone,
         kind, critical_keys, source_kind, source_id, measured_at, message, status, created_at) VALUES ?`,
        [priorUpdates.map(([id, phone, minutes]) => {
          const stamp = new Date(now - minutes * 60_000).toISOString().slice(0, 23).replace('T', ' ');
          return [id, state.fishpen_id, 1, 1, 'Cuyab A', phone === ownerPhone ? 'owner' : 'caretaker', phone,
            'update', 'ph', 'telemetry', id, stamp, 'Fixture only', 'accepted', stamp];
        })]);

      await submit(104, 1);
      await drainIncidentSms(db, sender, true);
      assert.equal(calls.length, start, 'one Critical DO sample does not confirm');
      await submit(105, 2);
      await drainIncidentSms(db, sender, true);
      assert.equal(calls.length, start, 'owner is on cooldown');

      await db.query('UPDATE sms_critical_notifications SET created_at = DATE_SUB(created_at, INTERVAL 20 MINUTE) WHERE source_id = 401');
      await submit(106, 3);
      await drainIncidentSms(db, sender, true);
      assert.deepEqual(calls.slice(start).map(call => call.phone), [ownerPhone]);

      await db.query('UPDATE sms_critical_notifications SET created_at = DATE_SUB(created_at, INTERVAL 24 HOUR) WHERE source_id = 403');
      await submit(107, 4);
      await drainIncidentSms(db, sender, true);
      await submit(108, 5);
      await drainIncidentSms(db, sender, true);
      assert.deepEqual(calls.slice(start).map(call => call.phone), [ownerPhone]);
      assert.ok(calls.slice(start).every(call => call.message.startsWith("Cuyab's Bay Pen UPDATE: Kritikal\n") &&
        call.message.includes('pH: 5; DO: 2.4 mg/L')));
      const updates = await rows(`SELECT incident_id, kind, critical_keys FROM sms_critical_notifications
        WHERE source_id IN (106, 107) AND owner_user_id = 1 ORDER BY id`);
      assert.deepEqual(updates.map(row => [row.incident_id, row.kind, row.critical_keys]),
        [[state.incident_id, 'update', 'ph,dissolvedOxygen']]);
    });
    await t.test('multiple fishpens and device reassignment do not leak recipients', async () => {
      const a = await newPen('+639444444444'), b = await newPen('+639555555555', 2); const start = calls.length;
      await queue(a); await queue(b, 34, 2); await queue(b, 34, 1); await drainWaterSms(db, sender, true);
      assert.deepEqual(calls.slice(start).map(c => c.phone).sort(), ['+639111111111', '+639222222222', '+639444444444', '+639555555555']);
      const input = { owner: 1, deviceId: 1, sourceId: 5, sourceKind: 'test', measurements: sensorSmsMeasurements({ temperature: 34 }, { sampledAt: new Date().toISOString(), verifiedParameters: ['temperature'] }) };
      await queueWaterSms(db, input); await db.query('UPDATE sensor_devices SET owner_user_id=2 WHERE id=1');
      const before = calls.length; await drainWaterSms(db, sender, true); assert.equal(calls.length, before);
      await queueWaterSms(db, { ...input, owner: 2 }); await drainWaterSms(db, sender, true);
      assert.equal(calls.length, before + 1); assert.equal(calls.at(-1)!.phone, '+639222222222');
    });
    console.log(`Isolated SMS test database retained: ${database}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
    await db.end(); await root.end();
  }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import express from 'express';
import mysql, { type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { createAuthSession } from './auth';
import { migrateFishpenSms } from './migrations/fishpenSms';
import { migrateOwnerFishpen } from './migrations/ownerFishpen';
import { migrateSmsDemo } from './migrations/smsDemo';
import { sharedHardwareRouter } from './routes/sharedHardware';
import { adminSmsDemoRouter } from './routes/adminSmsDemo';
import { sensorSmsMeasurements } from './services/FishpenSms';
import { drainDemoIncidentSms, drainIncidentSms, queueDemoIncidentSms, queueIncidentSms } from './services/IncidentSms';
import { assignedFishpen } from './services/OwnerFishpen';

test('Monitoring Device transfers atomically and keeps readings and SMS incidents with their original fishpen',
  { skip: process.env.RUN_MONITORING_DEVICE_DB_TESTS !== '1', timeout: 60_000 }, async t => {
    const config = { host: '127.0.0.1', port: 3307, user: 'root', password: '' };
    const root = await mysql.createConnection(config);
    const [[instance]] = await root.query<RowDataPacket[]>('SELECT @@datadir AS datadir');
    assert.match(String(instance.datadir).replaceAll('\\', '/'), /\/pondsense-admin-report-test-[^/]+\/?$/i);
    const database = `pondsense_monitor_fixture_${Date.now()}`;
    await root.query(`CREATE DATABASE ${database}`);
    const db = mysql.createPool({ ...config, database, multipleStatements: true, timezone: 'Z' });
    t.after(async () => { await db.end(); await root.query(`DROP DATABASE ${database}`); await root.end(); });
    await db.query(`CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY, full_name VARCHAR(100) NOT NULL, phone VARCHAR(20) NOT NULL,
        password_hash VARCHAR(100) NOT NULL, role VARCHAR(12) NOT NULL, account_status VARCHAR(12) NOT NULL);
      CREATE TABLE admin_security (id INT PRIMARY KEY, admin_id INT NOT NULL, enforced BOOLEAN NOT NULL);
      CREATE TABLE admin_credentials (id INT PRIMARY KEY, admin_id INT NOT NULL, revoked_at DATETIME NULL);
      CREATE TABLE admin_audit_logs (admin_id INT, action VARCHAR(100), details TEXT);
      CREATE TABLE sensor_devices (id INT AUTO_INCREMENT PRIMARY KEY, device_name VARCHAR(100), api_key_hash VARCHAR(255),
        owner_user_id INT NULL, is_active BOOLEAN NOT NULL DEFAULT TRUE);
      CREATE TABLE harvest_batches (id INT PRIMARY KEY);
      INSERT INTO users VALUES (1, 'Test admin', '+639100000001', 'fixture', 'admin', 'ACTIVE');
      INSERT INTO admin_security VALUES (1, 1, TRUE);
      INSERT INTO admin_credentials VALUES (7, 1, NULL);`);
    await migrateFishpenSms(db);
    await migrateOwnerFishpen(db);
    await db.query(`CREATE TABLE registered_hardware (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL,
        chip_id CHAR(12) NOT NULL UNIQUE, credential_device_id INT NOT NULL UNIQUE);
      CREATE TABLE hardware_assignments (id CHAR(36) PRIMARY KEY, hardware_id INT NOT NULL,
        owner_user_id INT NOT NULL, fishpen_id INT NOT NULL, fishpen_name VARCHAR(100) NOT NULL,
        started_at DATETIME(3) NOT NULL, ended_at DATETIME(3) NULL,
        active_hardware_id INT GENERATED ALWAYS AS (IF(ended_at IS NULL, hardware_id, NULL)) STORED UNIQUE,
        active_fishpen_id INT GENERATED ALWAYS AS (IF(ended_at IS NULL, fishpen_id, NULL)) STORED UNIQUE);
      CREATE TABLE sensor_telemetry (id INT AUTO_INCREMENT PRIMARY KEY, device_id INT NOT NULL, hardware_id INT NOT NULL,
        owner_user_id INT NOT NULL, fishpen_id INT NOT NULL, assignment_id CHAR(36) NOT NULL, turbidity_raw INT, turbidity_voltage DECIMAL(7,3),
        turbidity_ntu DECIMAL(8,2), temperature_c DECIMAL(5,2), ph DECIMAL(4,2), dissolved_oxygen DECIMAL(5,2),
        client_reading_id VARCHAR(80) NOT NULL, sampled_at DATETIME, water_contact_confirmed BOOLEAN NOT NULL,
        recorded_at DATETIME NOT NULL, synced_at DATETIME(3) NULL, UNIQUE KEY one_upload (device_id, client_reading_id));
      ALTER TABLE sms_critical_state ADD COLUMN assignment_id CHAR(36) NULL;
      ALTER TABLE sms_critical_notifications ADD COLUMN assignment_id CHAR(36) NULL;`);
    await migrateSmsDemo(db);
    for (const [name, value] of Object.entries({ IPROG_SMS_API_TOKEN: '', PONDSENSE_PAUSE_HARDWARE_UPLOADS: '',
      IPROG_SMS_DEMO_ENABLED: 'false', IPROG_SMS_DEMO_DEVICE_ID: '', IPROG_SMS_DEMO_FISHPEN_ID: '', IPROG_SMS_DEMO_PHONE: '',
      IPROG_SMS_DEMO_FROM_UTC: '', IPROG_SMS_DEMO_UNTIL_UTC: '',
      WATER_SMS_THRESHOLDS_REVIEWED: 'true', WATER_SMS_RULES_REFERENCE: 'Test fixture only, not a threshold approval' })) {
      const before = process.env[name];
      process.env[name] = value;
      t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
    }

    const farmer = async (name: string, phone: string, fishpen: string) => {
      const [user] = await db.execute<ResultSetHeader>("INSERT INTO users (full_name, phone, password_hash, role, account_status) VALUES (?, ?, 'fixture', 'farmer', 'ACTIVE')", [name, phone]);
      const [pen] = await db.execute<ResultSetHeader>('INSERT INTO sms_fishpens (owner_user_id, name) VALUES (?, ?)', [user.insertId, fishpen]);
      await db.execute('INSERT INTO owner_fishpen_assignments (owner_user_id, fishpen_id) VALUES (?, ?)', [user.insertId, pen.insertId]);
      return { ownerId: user.insertId, fishpenId: pen.insertId, phone };
    };
    const a = await farmer('Farmer A', '+639144444444', 'Pen A');
    const b = await farmer('Farmer B', '+639155555555', 'Pen B');
    await db.execute("UPDATE sms_fishpens SET caretaker_phone = '+639133333333', caretaker_enabled = TRUE WHERE id = ?", [b.fishpenId]);
    const queue: Promise<void>[] = [];
    const app = express().use(express.json()).use('/api', adminSmsDemoRouter(db, true)).use('/api', sharedHardwareRouter(db, true, body => ({
      error: null, values: { rawValue: 1100, voltage: 1.628, ntu: 110, temperatureC: 28, ph: typeof body.ph === 'number' ? body.ph : null }
    }), event => {
      const input = { owner: event.owner, deviceId: event.deviceId, fishpenId: event.fishpenId,
        assignmentId: event.assignmentId, sourceId: event.telemetryId, sourceKind: 'telemetry' as const,
        measurements: sensorSmsMeasurements(event.snapshot, event.body) };
      queue.push(queueIncidentSms(db, input), queueDemoIncidentSms(db, input));
    }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    const session = (id: number, role: 'admin' | 'farmer', key?: number) => {
      let cookie = '';
      createAuthSession({ cookie: (name: string, token: string) => { cookie = `${name}=${token}`; } } as never, id, role, 0, key);
      return cookie;
    };
    const adminCookie = session(1, 'admin', 7);
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
    const req = async (path: string, body?: object, cookie = '', key = '', origin = 'http://localhost:5173') => {
      const result = await fetch(base + path, { method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie && { Cookie: cookie }), ...(key && { 'X-API-Key': key }) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: result.status, data: await result.json() };
    };
    const adminReq = (path: string, body?: object) => req('/admin/hardware' + path, body, adminCookie);
    assert.equal((await req('/admin/hardware', undefined, session(a.ownerId, 'farmer'))).status, 403);
    assert.equal((await req('/admin/hardware', undefined, session(1, 'admin'))).status, 403);
    assert.equal((await req('/admin/hardware')).status, 401);
    const chipId = '001122AABBCC';
    const registration = await adminReq('', { name: 'Test ESP32', chipId });
    assert.equal(registration.status, 201, JSON.stringify(registration.data));
    const { hardwareId, deviceKey } = registration.data;
    const assign = (id: number, target: typeof a, previousAssignmentId?: string) =>
      adminReq(`/${id}/assign`, { ownerId: target.ownerId, fishpenId: target.fishpenId, confirmedMoved: true, previousAssignmentId });
    const first = await assign(hardwareId, a);
    assert.equal(first.status, 200);
    const firstId = first.data.assignmentId;
    const sync = (key = deviceKey) => req('/v2/hardware/assignment', { chipId }, '', key);
    assert.equal((await sync('wrong-fixture-key')).status, 401);
    assert.equal((await sync()).data.assignmentId, firstId);
    const uploadBody = (assignmentId: string, clientReadingId: string) => ({
      chipId, assignmentId, clientReadingId, ph: 5.8, dissolvedOxygen: 2.4,
      verifiedParameters: ['ph', 'dissolvedOxygen'], waterContactConfirmed: true, sampledAt: new Date().toISOString()
    });
    const upload = async (body: Omit<ReturnType<typeof uploadBody>, 'ph'> & { ph: number | null }) => {
      const result = await req('/v2/hardware/readings', body, '', deviceKey);
      await Promise.all(queue.splice(0));
      return result;
    };
    await delay(15);
    const firstSample = uploadBody(firstId, 'pen-a-sample-1');
    assert.equal((await upload(firstSample)).status, 201);
    assert.equal((await upload(uploadBody(firstId, 'pen-a-sample-2'))).status, 201);
    const [[firstNotice]] = await db.query<RowDataPacket[]>('SELECT incident_id, status, critical_keys, recipient_phone FROM sms_critical_notifications WHERE assignment_id = ?', [firstId]);
    assert.deepEqual([firstNotice.status, firstNotice.critical_keys, firstNotice.recipient_phone], ['pending', 'ph,dissolvedOxygen', a.phone]);
    const [oldRows] = await db.query<RowDataPacket[]>('SELECT id, owner_user_id, fishpen_id, assignment_id FROM sensor_telemetry WHERE assignment_id = ?', [firstId]);
    const [online] = (await adminReq('')).data.hardware;
    assert.equal(online.status, 'Online'); assert.ok(online.lastUpload);

    const transfer = { ownerId: b.ownerId, fishpenId: b.fishpenId, confirmedMoved: true, previousAssignmentId: firstId };
    assert.equal((await req(`/admin/hardware/${hardwareId}/assign`, transfer, adminCookie, '', 'https://invalid.example')).status, 403);
    assert.equal((await adminReq(`/${hardwareId}/assign`, { ...transfer, confirmedMoved: false })).status, 400);
    assert.equal((await assign(hardwareId, b)).status, 409);
    assert.equal((await assign(hardwareId, b, randomUUID())).status, 409);
    assert.equal((await assign(hardwareId, { ...b, fishpenId: a.fishpenId }, firstId)).status, 409);
    const spare = await adminReq('', { name: 'Fixture spare', chipId: '001122AABBEE' });
    const occupied = await assign(spare.data.hardwareId, b);
    assert.equal(occupied.status, 200);
    assert.equal((await assign(hardwareId, b, firstId)).status, 409);
    assert.equal((await sync()).data.assignmentId, firstId);
    const [[stillPending]] = await db.query<RowDataPacket[]>('SELECT status FROM sms_critical_notifications WHERE assignment_id = ?', [firstId]);
    assert.equal(stillPending.status, 'pending');
    assert.equal((await adminReq(`/${spare.data.hardwareId}/unassign`, { assignmentId: occupied.data.assignmentId })).status, 200);

    const moved = await assign(hardwareId, b, firstId);
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    const secondId = moved.data.assignmentId;
    assert.notEqual(secondId, firstId);
    assert.equal((await sync()).data.assignmentId, secondId);
    assert.equal((await assignedFishpen(db, a.ownerId, false, true))?.deviceId, null);
    assert.equal((await assignedFishpen(db, b.ownerId, false, true))?.deviceId, online.credentialDeviceId);
    const [unstarted] = (await adminReq('')).data.hardware;
    assert.equal(unstarted.fishpen, 'Pen B'); assert.equal(unstarted.lastUpload, null);
    const [[ended]] = await db.query<RowDataPacket[]>('SELECT status FROM sms_critical_incidents WHERE id = ?', [firstNotice.incident_id]);
    const [[cancelled]] = await db.query<RowDataPacket[]>('SELECT status FROM sms_critical_notifications WHERE assignment_id = ?', [firstId]);
    assert.equal(ended.status, 'ended'); assert.equal(cancelled.status, 'cancelled');
    assert.equal((await upload(uploadBody(firstId, 'buffered-pen-a'))).status, 409);
    assert.equal((await upload({ ...firstSample, assignmentId: secondId })).status, 409);
    await delay(15);
    assert.equal((await upload(uploadBody(secondId, 'pen-b-sample-1'))).status, 201);
    const [notConfirmed] = await db.query<RowDataPacket[]>('SELECT id FROM sms_critical_notifications WHERE assignment_id = ?', [secondId]);
    assert.equal(notConfirmed.length, 0);
    assert.equal((await upload(uploadBody(secondId, 'pen-b-sample-2'))).status, 201);
    const [unchanged] = await db.query<RowDataPacket[]>('SELECT id, owner_user_id, fishpen_id, assignment_id FROM sensor_telemetry WHERE assignment_id = ?', [firstId]);
    assert.deepEqual(unchanged, oldRows);
    const [newRows] = await db.query<RowDataPacket[]>('SELECT owner_user_id, fishpen_id FROM sensor_telemetry WHERE assignment_id = ?', [secondId]);
    assert.deepEqual(newRows.map(row => [row.owner_user_id, row.fishpen_id]), [[b.ownerId, b.fishpenId], [b.ownerId, b.fishpenId]]);
    const mockDelivery: string[] = [];
    await drainIncidentSms(db, async phone => {
      mockDelivery.push(phone); return { configured: true, ok: true, message: 'Fake sender only' };
    }, true, true);
    assert.deepEqual(mockDelivery, [b.phone]);
    const [onlineAgain] = (await adminReq('')).data.hardware;
    assert.equal(onlineAgain.status, 'Online'); assert.ok(onlineAgain.lastUpload);

    const demoPhone = '639177777777';
    const demoMock: { phone: string; message: string }[] = [];
    let credits = 2;
    const provider = {
      credits: async (token: string) => { assert.equal(token, 'mock-demo-token'); return credits; },
      send: async (_token: string, phone: string, message: string) => {
        demoMock.push({ phone, message });
        return 'accepted' as const;
      }
    };
    const liveRows = () => db.query<RowDataPacket[]>('SELECT id, status, recipient_phone FROM sms_critical_notifications ORDER BY id').then(([rows]) => rows);
    const demoRows = () => db.query<RowDataPacket[]>('SELECT status, critical_keys, recipient_phone, provider_response FROM sms_demo_notifications ORDER BY id').then(([rows]) => rows);
    const liveBeforeDemo = await liveRows();
    const startDemo = () => {
      process.env.IPROG_SMS_DEMO_FROM_UTC = new Date().toISOString();
      process.env.IPROG_SMS_DEMO_UNTIL_UTC = new Date(Date.now() + 60_000).toISOString();
    };
    Object.assign(process.env, {
      WATER_SMS_THRESHOLDS_REVIEWED: 'false', IPROG_SMS_API_TOKEN: 'mock-demo-token', IPROG_SMS_DEMO_ENABLED: 'true',
      IPROG_SMS_DEMO_DEVICE_ID: String(online.credentialDeviceId), IPROG_SMS_DEMO_FISHPEN_ID: String(a.fishpenId), IPROG_SMS_DEMO_PHONE: demoPhone
    });
    startDemo();
    const demoStatus = async () => (await req('/admin/sms-demo', undefined, adminCookie)).data;
    assert.equal((await demoStatus()).assignmentMatches, false);
    assert.equal((await demoStatus()).active, false);
    assert.equal((await upload(uploadBody(secondId, 'outside-demo-scope'))).status, 201);
    assert.equal((await demoRows()).length, 0);
    process.env.IPROG_SMS_DEMO_FISHPEN_ID = String(b.fishpenId);
    const status = await demoStatus();
    assert.equal(status.assignmentMatches, true);
    assert.equal(status.windowStatus, 'open');
    assert.equal(status.active, true);
    const doOnly = (id: string) => ({ ...uploadBody(secondId, id), ph: null, verifiedParameters: ['dissolvedOxygen'] });
    for (const id of ['offline-critical-1', 'offline-critical-2']) {
      const replay = await req('/v2/hardware/sync', doOnly(id), '', deviceKey);
      assert.equal(replay.status, 201);
    }
    assert.equal(queue.length, 0);
    assert.equal((await demoRows()).length, 0);
    assert.equal((await upload({ ...uploadBody(secondId, 'unverified'), dissolvedOxygen: 6, verifiedParameters: ['dissolvedOxygen'] })).status, 201);
    const demoFirst = doOnly('demo-first');
    assert.equal((await upload(demoFirst)).status, 201);
    await upload(demoFirst);
    await drainDemoIncidentSms(db, provider);
    assert.equal((await demoRows()).length, 0);
    assert.equal(demoMock.length, 0);
    await delay(15);
    assert.equal((await upload(doOnly('demo-second'))).status, 201);
    await drainDemoIncidentSms(db, provider);
    assert.equal(demoMock.length, 1);
    assert.equal(demoMock[0].phone, demoPhone);
    assert.match(demoMock[0].message, /^TEST ALERT - .*\n[^\n]*\nDO: 2\.4 mg\/L\n/);
    const [notice] = await demoRows();
    assert.deepEqual([notice.status, notice.critical_keys, notice.recipient_phone], ['accepted', 'dissolvedOxygen', demoPhone]);
    await upload(doOnly('demo-still-critical'));
    await drainDemoIncidentSms(db, provider);
    assert.equal(demoMock.length, 1);

    credits = 0;
    await delay(15);
    startDemo();
    await upload(uploadBody(secondId, 'no-credit-first'));
    await delay(15);
    await upload(uploadBody(secondId, 'no-credit-second'));
    await drainDemoIncidentSms(db, provider);
    assert.equal(demoMock.length, 1);
    assert.match((await demoRows())[1].provider_response, /Insufficient/);
    process.env.IPROG_SMS_DEMO_UNTIL_UTC = new Date().toISOString();
    assert.equal((await demoStatus()).windowStatus, 'expired');
    await upload(uploadBody(secondId, 'expired-demo'));
    await drainDemoIncidentSms(db, provider);
    assert.equal((await demoRows()).length, 2);
    assert.deepEqual(await liveRows(), liveBeforeDemo);

    const replaced = await adminReq(`/${hardwareId}/key`, {});
    assert.equal(replaced.status, 200);
    assert.equal((await sync()).status, 401);
    assert.equal((await sync(replaced.data.deviceKey)).data.assignmentId, secondId);
  });

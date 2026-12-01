import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { loadSensorTrend } from './SensorTrend';

test('trend SQL returns real bucket snapshots, bounds by Manila time, and keeps owners and legacy devices scoped',
  { skip: process.env.RUN_TREND_DB_TESTS !== '1' }, async () => {
    const db = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: 'root', password: '' });
    let fixture: string | undefined;
    try {
      const [[server]] = await db.query<RowDataPacket[]>('SELECT @@datadir AS directory');
      assert.match(String(server.directory).replaceAll('\\', '/'), /\/pondsense-admin-report-test-[^/]+\/?$/i);
      fixture = `trend_fixture_${randomUUID().replaceAll('-', '')}`;
      await db.query(`CREATE DATABASE ${fixture}`);
      await db.query(`USE ${fixture}`);
      await db.query(`CREATE TABLE sensor_devices (id INT PRIMARY KEY, owner_user_id INT, device_name VARCHAR(32))`);
      await db.query(`CREATE TABLE sensor_telemetry (
        id INT PRIMARY KEY, device_id INT, owner_user_id INT, sampled_at DATETIME NULL, recorded_at DATETIME,
        water_contact_confirmed BOOLEAN, assignment_id VARCHAR(32), turbidity_raw INT, turbidity_voltage DECIMAL(7,3),
        turbidity_ntu DECIMAL(8,2), temperature_c DECIMAL(5,2), ph DECIMAL(4,2), dissolved_oxygen DECIMAL(5,2), synced_at DATETIME(3)
      )`);
      await db.query("INSERT INTO sensor_devices VALUES (1, 1, 'First board'), (2, 2, 'Second board'), (3, 1, 'Alternate board')");
      const readings: Array<[number, number, number, string | null, boolean]> = [
        [1, 1, 1, '2026-11-17 15:59:59', true],
        [2, 1, 1, '2026-11-17 16:00:00', true],
        [3, 1, 1, '2026-11-23 15:59:59', true],
        [4, 1, 1, '2026-11-23 16:01:00', true],
        [5, 1, 1, '2026-11-23 16:09:00', true],
        [6, 1, 1, '2026-11-23 16:09:00', true],
        [7, 1, 1, '2026-11-23 16:14:00', false],
        [8, 1, 1, '2026-11-23 16:16:00', true],
        [9, 2, 2, '2026-11-23 16:19:00', true],
        [10, 1, 1, '2026-11-23 16:31:00', true],
        [11, 1, 1, null, true],
        [12, 3, 1, '2026-11-23 16:20:00', true]
      ];
      for (let i = 0; i < 80; i++) readings.push([100 + i, 1, 1, `2026-11-23 16:0${Math.floor(i / 60) + 7}:${String(i % 60).padStart(2, '0')}`, true]);
      await db.query(`INSERT INTO sensor_telemetry (id, device_id, owner_user_id, sampled_at, water_contact_confirmed) VALUES ?`, [readings]);
      await db.query("UPDATE sensor_telemetry SET synced_at = '2026-11-23 17:00:00' WHERE id = 12");
      const now = Date.parse('2026-11-23T16:30:00Z');
      const ids = async (days: 1 | 7 | 30, legacyDeviceId?: number) => {
        const [rows] = await loadSensorTrend(db, { ownerId: 1, legacyDeviceId }, days, now);
        return rows.map(row => row.id);
      };
      assert.deepEqual(await ids(1), [3, 6, 12]);
      assert.deepEqual(await ids(1, 1), [3, 6, 8]);
      assert.deepEqual(await ids(7), [2, 3, 12]);
      assert.deepEqual(await ids(30), [1, 2, 3, 12]);
      const [rows] = await loadSensorTrend(db, { ownerId: 1 }, 7, now);
      assert.equal(rows[2].sampled_iso, '2026-11-23T16:20:00Z');
      assert.equal(rows[2].synced_iso, '2026-11-23T17:00:00Z');
      assert.equal(rows[2].dissolved_oxygen, null);
    } finally {
      try {
        if (fixture) await db.query(`DROP DATABASE IF EXISTS ${fixture}`);
      } finally { await db.end(); }
    }
  });

import assert from 'node:assert/strict';
import test from 'node:test';
import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import { loadReadingHistory, readingHistoryBounds } from './ReadingHistory';

test('reading date bounds reject malformed or repeated params and use an exclusive PHT end', () => {
  assert.equal(readingHistoryBounds(undefined, undefined), undefined);
  assert.equal(readingHistoryBounds('2026-11-28', undefined), null);
  assert.equal(readingHistoryBounds(['2026-11-28'], '2026-11-28'), null);
  assert.equal(readingHistoryBounds('2026-11-29', '2026-11-28'), null);
  assert.deepEqual(readingHistoryBounds('2026-11-28', '2026-11-28')?.map(d => d.toISOString()), [
    '2026-11-27T16:00:00.000Z', '2026-11-28T16:00:00.000Z'
  ]);
});

test('shared hardware history uses UTC for measured time and date filtering', async () => {
  const bounds = readingHistoryBounds('2026-12-02', '2026-12-02');
  assert.ok(bounds);
  const db = {
    execute: async (_sql: string, parameters: unknown[]) => {
      assert.deepEqual(parameters, [2, ...bounds, 2, '2026-12-01 16:00:00.000', '2026-12-02 16:00:00.000', ...bounds]);
      return [[{
        id: 'sensor-76',
        input_mode: 'sensor',
        recorded_at: new Date('2026-12-01T16:44:23+08:00'),
        recorded_utc: '2026-12-01T16:44:23.000000Z',
        synced_at: '2026-12-01T16:46:35Z'
      }], []];
    }
  } as unknown as Pick<Pool, 'execute'>;
  const [row] = await loadReadingHistory(db, 2, bounds);
  assert.equal(row.recordedAt, '2026-12-01T16:44:23.000Z');
  assert.equal(row.syncedAt, '2026-12-01T16:46:35Z');
});

const port = Number(process.env.READING_HISTORY_TEST_PORT);
test('database applies range before row limits and retains farmer and water-contact filters', { skip: !port }, async () => {
  const db = mysql.createPool({ host: '127.0.0.1', port, user: 'root', password: '', timezone: 'Z', connectionLimit: 1 });
  const conn = await db.getConnection();
  try {
    const [[instance]] = await conn.query<RowDataPacket[]>('SELECT @@datadir AS datadir');
    assert.match(String(instance.datadir).replaceAll('\\', '/'), /\/pondsense-(?:reading-history-test|admin-report-test)-[^/]+\/?$/i);
    await conn.query('USE mysql');
    await conn.query(`CREATE TEMPORARY TABLE water_readings (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, input_mode VARCHAR(10),
      recorded_at DATETIME, ph DECIMAL(4,2), temperature DECIMAL(5,2), dissolved_oxygen DECIMAL(5,2),
      turbidity DECIMAL(8,2), ammonia DECIMAL(7,3), best_fish VARCHAR(100), best_score DECIMAL(6,2))`);
    await conn.query('CREATE TEMPORARY TABLE hardware_assignments (id INT PRIMARY KEY, fishpen_name VARCHAR(100))');
    await conn.query(`CREATE TEMPORARY TABLE sensor_telemetry (id INT PRIMARY KEY, owner_user_id INT, fishpen_id INT, assignment_id INT, sampled_at DATETIME,
      recorded_at DATETIME, ph DECIMAL(4,2), temperature_c DECIMAL(5,2), dissolved_oxygen DECIMAL(5,2), turbidity_ntu DECIMAL(8,2),
      turbidity_voltage DECIMAL(5,3), turbidity_raw INT, water_contact_confirmed BOOLEAN, synced_at DATETIME)`);
    await conn.query('INSERT INTO water_readings (user_id,input_mode,recorded_at) VALUES ?', [[
      [2, 'manual', '2026-11-27 15:59:59'], [2, 'manual', '2026-11-27 16:00:00'],
      [2, 'manual', '2026-11-28 16:00:00'], [3, 'manual', '2026-11-27 16:00:01'],
      ...Array.from({ length: 50 }, () => [2, 'manual', '2026-11-29 00:00:00'])
    ]]);
    await conn.query(`INSERT INTO sensor_telemetry (id,owner_user_id,sampled_at,recorded_at,water_contact_confirmed) VALUES
      (1,2,'2026-11-28 15:59:59','2026-11-30 00:00:00',TRUE),
      (2,2,'2026-11-28 15:59:59','2026-11-30 00:00:00',FALSE),
      (3,3,'2026-11-28 15:59:59','2026-11-30 00:00:00',TRUE),
      (4,2,NULL,'2026-11-28 12:00:00',TRUE)`);
    await conn.execute('UPDATE sensor_telemetry SET turbidity_voltage = 1.628, turbidity_raw = 2000 WHERE id = 1');
    await conn.execute("UPDATE water_readings SET ammonia = 0.2, best_fish = 'Legacy', best_score = 90 WHERE id = 2");
    assert.ok(!(await loadReadingHistory(conn, 2)).some(row => row.id === '2'));
    const bounds = readingHistoryBounds('2026-11-28', '2026-11-28');
    assert.ok(bounds);
    const result = await loadReadingHistory(conn, 2, bounds);
    assert.deepEqual(result.map(row => row.id), ['sensor-1', 'sensor-4', '2']);
    assert.equal(result[0].turbidity, null);
    assert.equal(result[0].turbidityVoltage, 1.628);
    assert.equal(result[0].turbidityRaw, 2000);
    assert.equal(result[2].bestFish, '');
    assert.equal(result[2].score, null);
    assert.ok(result.every(row => !Object.hasOwn(row, 'ammonia')));
    assert.equal(result[2].recordedAt, '2026-11-27T16:00:00.000Z');
  } finally {
    conn.release();
    await db.end();
  }
});

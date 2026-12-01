import { pool } from './db';
import type { RowDataPacket } from 'mysql2/promise';

if (!pool) throw new Error('Configure MySQL before migrating offline telemetry.');
try {
  const [columns] = await pool.query<RowDataPacket[]>(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sensor_telemetry' AND COLUMN_NAME = 'synced_at'");
  if (!columns.length) await pool.query('ALTER TABLE sensor_telemetry ADD COLUMN synced_at DATETIME(3) NULL');
} finally {
  await pool.end();
}

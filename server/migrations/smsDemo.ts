import type { Pool } from 'mysql2/promise';
import { demoSmsTables } from '../services/DefenseSms';

export async function migrateSmsDemo(db: Pool) {
  // Run after the shared hardware migration. LIKE copies structure, not live records.
  await db.query(`CREATE TABLE IF NOT EXISTS ${demoSmsTables.state} LIKE sms_critical_state`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${demoSmsTables.incidents} LIKE sms_critical_incidents`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${demoSmsTables.notifications} LIKE sms_critical_notifications`);
}

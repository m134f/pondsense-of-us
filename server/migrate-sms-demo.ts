import { pool } from './db';
import { migrateSmsDemo } from './migrations/smsDemo';

if (!pool) throw new Error('Configure the database before running the isolated SMS demo migration.');
try {
  await migrateSmsDemo(pool);
  console.log('Isolated SMS demo tables are ready.');
} finally {
  await pool.end();
}

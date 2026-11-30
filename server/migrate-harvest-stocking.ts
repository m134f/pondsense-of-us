import { pool } from './db';
import { migrateHarvestStocking } from './migrations/harvestStocking';

if (!pool) throw new Error('Configure the database before running the harvest stocking migration.');
try {
  await migrateHarvestStocking(pool);
  console.log('Harvest stocking schema is ready.');
} finally {
  await pool.end();
}

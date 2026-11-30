import type { Pool, RowDataPacket } from 'mysql2/promise';

export async function migrateHarvestStocking(db: Pick<Pool, 'query'>) {
  for (const [table, count, weight] of [
    ['harvest_batches', 'stocked_count', 'stocked_weight_kg'],
    ['harvest_mortalities', 'dead_count', 'dead_weight_kg']
  ]) {
    const [columns] = await db.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${table}`);
    const existingCount = columns.find(column => column.Field === count);
    if (!existingCount) throw new Error(`Missing legacy column ${table}.${count}`);
    const changes = [];
    if (existingCount.Null === 'NO') changes.push(`MODIFY COLUMN ${count} INT NULL`);
    if (!columns.some(column => column.Field === weight)) changes.push(`ADD COLUMN ${weight} DECIMAL(13,3) NULL`);
    if (changes.length) await db.query(`ALTER TABLE ${table} ${changes.join(', ')}`);
  }
}

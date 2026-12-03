import type { Pool, RowDataPacket } from 'mysql2/promise';
import { historyTimestamp, isHistoryDay, shiftHistoryDay } from '../../src/lib/historyDates';
import type { SessionRecord } from '../../src/types';

export function readingHistoryBounds(from: unknown, to: unknown) {
  if (from === undefined && to === undefined) return undefined;
  if (!isHistoryDay(from) || !isHistoryDay(to) || from > to || to === '9999-12-31') return null;
  // Application readings use Philippine calendar days; the upper bound is exclusive.
  return [new Date(`${from}T00:00:00+08:00`), new Date(`${shiftHistoryDay(to, 1)}T00:00:00+08:00`)] as const;
}

export async function loadReadingHistory(db: Pick<Pool, 'execute'>, owner: number, bounds?: NonNullable<ReturnType<typeof readingHistoryBounds>>, source: 'all' | 'offline' = 'all') {
  const range = (column: string) => bounds ? ` AND ${column} >= ? AND ${column} < ?` : '';
  const dates = bounds ?? [];
  const sensorTime = 'COALESCE(t.sampled_at, t.recorded_at)';
  // Shared-device timestamps are written as UTC, independent of the MySQL client timezone.
  const utcDates = dates.map(date => date.toISOString().slice(0, 23).replace('T', ' '));
  const sensorRange = bounds ? ` AND (
    (t.assignment_id IS NOT NULL${range(sensorTime)}) OR (t.assignment_id IS NULL${range(sensorTime)})
  )` : '';
  const sensorQuery = (offline: boolean) => `SELECT CONCAT('sensor-', t.id) AS id, 'sensor' AS input_mode, ${sensorTime} AS recorded_at, ph,
        temperature_c AS temperature, dissolved_oxygen, turbidity_ntu AS turbidity,
        t.turbidity_voltage, t.turbidity_raw, NULL AS best_fish, NULL AS best_score, t.fishpen_id, a.fishpen_name,
        DATE_FORMAT(t.synced_at, '%Y-%m-%dT%H:%i:%sZ') AS synced_at,
        CASE WHEN t.assignment_id IS NOT NULL THEN DATE_FORMAT(${sensorTime}, '%Y-%m-%dT%H:%i:%s.%fZ') END AS recorded_utc
        FROM sensor_telemetry t LEFT JOIN hardware_assignments a ON a.id = t.assignment_id
        WHERE t.owner_user_id = ? AND t.water_contact_confirmed = TRUE${sensorRange}
          AND t.synced_at IS ${offline ? 'NOT NULL' : 'NULL'}
        ORDER BY ${sensorTime} DESC, t.id DESC LIMIT 50`;
  const sensorParams = [owner, ...utcDates, ...dates];
  const [rows] = await db.execute<RowDataPacket[]>(source === 'offline' ? sensorQuery(true) :
    `SELECT * FROM (
       (SELECT CAST(id AS CHAR) AS id, input_mode, recorded_at, ph, temperature,
        dissolved_oxygen, turbidity, NULL AS turbidity_voltage, NULL AS turbidity_raw,
        CASE WHEN ammonia IS NULL THEN best_fish END AS best_fish,
        CASE WHEN ammonia IS NULL THEN best_score END AS best_score, NULL AS fishpen_id, NULL AS fishpen_name,
        NULL AS synced_at, NULL AS recorded_utc
        FROM water_readings WHERE user_id = ?${range('recorded_at')} ORDER BY recorded_at DESC, id DESC LIMIT 50)
       UNION ALL
       (${sensorQuery(false)})
       UNION ALL
       (${sensorQuery(true)})
     ) AS history ORDER BY recorded_at DESC, id DESC`,
    source === 'offline' ? sensorParams : [owner, ...dates, ...sensorParams, ...sensorParams]
  );
  return rows.map((row): SessionRecord => {
    const storedTime = row.recorded_utc ?? row.recorded_at;
    const recorded = storedTime ? new Date(storedTime) : null;
    const validTime = recorded && Number.isFinite(recorded.getTime()) ? recorded : null;
    return {
      id: String(row.id),
      timestamp: validTime ? historyTimestamp(validTime) : '',
      recordedAt: validTime?.toISOString(),
      inputMode: row.input_mode,
      ...(row.synced_at ? { syncedAt: String(row.synced_at) } : {}),
      turbidityEstimated: false,
      ph: row.ph === null ? null : Number(row.ph),
      ...(row.fishpen_id == null ? {} : { fishpenId: Number(row.fishpen_id), fishpenName: row.fishpen_name }),
      temperature: row.temperature === null ? null : Number(row.temperature),
      dissolvedOxygen: row.dissolved_oxygen === null ? null : Number(row.dissolved_oxygen),
      turbidity: row.turbidity === null ? null : Number(row.turbidity),
      ...(row.turbidity_voltage == null ? {} : { turbidityVoltage: Number(row.turbidity_voltage) }),
      ...(row.turbidity_raw == null ? {} : { turbidityRaw: Number(row.turbidity_raw) }),
      bestFish: String(row.best_fish || ''),
      score: row.best_score === null ? null : Number(row.best_score)
    };
  });
}

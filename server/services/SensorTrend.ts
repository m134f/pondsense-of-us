import type { Pool, RowDataPacket } from 'mysql2/promise';
import { trendWindowStart, type TrendRange } from '../../src/lib/sensorTrends';

export function loadSensorTrend(
  db: Pick<Pool, 'execute'>,
  scope: { ownerId: number; legacyDeviceId?: number },
  days: TrendRange,
  now = Date.now()
) {
  const bucket = days === 1
    ? "TIMESTAMPDIFF(MINUTE, '1970-01-01 00:00:00', t.sampled_at) DIV 15"
    : 'DATE(t.sampled_at + INTERVAL 8 HOUR)';
  const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  const legacy = scope.legacyDeviceId !== undefined;
  return db.execute<RowDataPacket[]>(`
    WITH ranked AS (
      SELECT t.id, ROW_NUMBER() OVER (PARTITION BY ${bucket} ORDER BY t.sampled_at DESC, t.id DESC) AS position_in_bucket
      FROM sensor_telemetry t
      ${legacy ? 'INNER JOIN sensor_devices d ON d.id = t.device_id' : ''}
      WHERE t.owner_user_id = ? ${legacy ? 'AND d.owner_user_id = ? AND d.id = ?' : ''}
        AND t.water_contact_confirmed = TRUE AND t.sampled_at BETWEEN ? AND ?
    )
    SELECT t.id, t.device_id, t.turbidity_raw, t.turbidity_voltage, t.turbidity_ntu,
           t.temperature_c, t.ph, t.dissolved_oxygen, t.assignment_id, d.device_name,
           DATE_FORMAT(t.recorded_at, '%Y-%m-%dT%H:%i:%sZ') AS received_iso,
           DATE_FORMAT(t.sampled_at, '%Y-%m-%dT%H:%i:%sZ') AS sampled_iso,
           DATE_FORMAT(t.synced_at, '%Y-%m-%dT%H:%i:%sZ') AS synced_iso
    FROM ranked r
    JOIN sensor_telemetry t ON t.id = r.id
    JOIN sensor_devices d ON d.id = t.device_id
    WHERE r.position_in_bucket = 1
    ORDER BY t.sampled_at, t.id`, [
    scope.ownerId, ...(scope.legacyDeviceId === undefined ? [] : [scope.ownerId, scope.legacyDeviceId]),
    utc(trendWindowStart(days, now)), utc(now)
  ]);
}

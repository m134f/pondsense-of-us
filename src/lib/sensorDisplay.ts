import { chartValue } from './waterGuidelines';

const sensorTurbidityCalibrationValidated: boolean = false;

export function sensorTurbidityValue(telemetry: { turbidityNtu: number | null; turbidityEstimated?: boolean }) {
  // Legacy numeric telemetry does not carry proof of calibration.
  return sensorTurbidityCalibrationValidated
    ? chartValue('turbidity', telemetry.turbidityNtu, telemetry.turbidityEstimated)
    : null;
}

type SensorTimes = { recordedAt: string; sampledAt?: string | null; receivedAt?: string };
const SENSOR_LIVE_MS = 15_000;

function oldestSensorTime(telemetry: SensorTimes | null) {
  if (!telemetry) return null;
  const sampledAt = Date.parse(telemetry.sampledAt === undefined ? telemetry.recordedAt : telemetry.sampledAt ?? '');
  const receivedAt = Date.parse(telemetry.receivedAt ?? telemetry.recordedAt);
  return Number.isFinite(sampledAt) && Number.isFinite(receivedAt) ? Math.min(sampledAt, receivedAt) : null;
}

export function sensorFreshUntil(telemetry: SensorTimes | null) {
  const time = oldestSensorTime(telemetry);
  return time === null ? null : time + SENSOR_LIVE_MS;
}

export function sensorConnectionState(telemetry: SensorTimes | null, now: number) {
  const time = oldestSensorTime(telemetry);
  if (time === null) return 'offline';
  const age = now - time;
  return age < SENSOR_LIVE_MS ? 'live' : age < 60_000 ? 'stale' : 'offline';
}

export function compareSensorSamples(a: SensorTimes & { id: number }, b: SensorTimes & { id: number }) {
  const time = (reading: SensorTimes) => Date.parse(reading.recordedAt) || 0;
  return time(a) - time(b) || a.id - b.id;
}

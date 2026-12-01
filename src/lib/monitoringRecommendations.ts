import { parameters, recommend, referenceThresholds } from './recommendations';
import { sensorConnectionState } from './sensorDisplay';

export const monitoringParameters = parameters;
export type MonitoringParameter = typeof monitoringParameters[number];
export type MonitoringSnapshot = NonNullable<Parameters<typeof sensorConnectionState>[0]> & {
  ph: number | null;
  temperatureC: number | null;
  turbidityNtu: number | null;
  turbidityEstimated?: boolean;
  voltage?: number | null;
  rawValue?: number | null;
  dissolvedOxygen?: number | null;
};

// The assigned-device endpoint supplies only confirmed water-contact snapshots.
export function monitoringAssessment(snapshot: MonitoringSnapshot | null, now: number) {
  if (!snapshot?.sampledAt || sensorConnectionState(snapshot, now) !== 'live') return [];
  const recordedAt = snapshot.sampledAt;
  const measurement = (value: number | null) => ({ value, source: 'sensor' as const, recordedAt });
  return recommend({
    ph: measurement(snapshot.ph),
    temperature: measurement(snapshot.temperatureC),
    dissolvedOxygen: measurement(snapshot.dissolvedOxygen ?? null),
    turbidity: { ...measurement(snapshot.turbidityNtu), estimated: snapshot.turbidityEstimated }
  }, referenceThresholds, now);
}

export function liveSensorRecommendations(snapshot: MonitoringSnapshot | null, now: number) {
  return monitoringAssessment(snapshot, now).filter(item =>
    item.state === 'safe' || item.state === 'warning' || item.state === 'critical'
  );
}

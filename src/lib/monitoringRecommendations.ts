import { isWaterParameter, parameters, recommend, referenceThresholds, type Recommendation } from './recommendations';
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

export function partitionMonitoringRecommendations(items: (Omit<Recommendation, 'parameter'> & { parameter: string })[], liveSampleTime: string | null) {
  const sampleTime = liveSampleTime === null ? NaN : Date.parse(liveSampleTime);
  const manual: Recommendation[] = [];
  const other: Recommendation[] = [];
  for (const item of items) {
    if (!isWaterParameter(item.parameter)) continue;
    const supported = { ...item, parameter: item.parameter };
    if (item.source === 'manual') manual.push(supported);
    else if (liveSampleTime === null ||
      (item.source === 'sensor' && Date.parse(item.recordedAt ?? '') !== sampleTime)) other.push(supported);
  }
  return { manual, other };
}

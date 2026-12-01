import assert from 'node:assert/strict';
import test from 'node:test';
import { fishDatabase } from '../data/fish';
import { analyzeSensorSuitability, monitoringStatuses, monitoringValues } from './sensorSuitability';

const [tilapia, bangus, mamali] = fishDatabase;
const readings = { ph: 7.5, temperatureC: 28, dissolvedOxygen: 6, turbidityNtu: 30 };

test('in-range percentage uses measured values and preserves ties without inventing suitability', () => {
  const values = monitoringValues({ ...readings, dissolvedOxygen: null, turbidityNtu: 29, turbidityEstimated: true });
  const result = analyzeSensorSuitability([tilapia, bangus, mamali], values, null);
  assert.deepEqual(result.missing, ['dissolvedOxygen', 'turbidity']);
  assert.deepEqual(result.matches.map(row => [row.fish.id, row.rank, row.percentage]), [['bangus', 1, 100], ['tilapia', 1, 100]]);
  assert.deepEqual(result.unscored.map(row => row.fish.id), ['mamali']);
});

test('legacy numeric turbidity cannot affect fish rank, coverage, or water status', () => {
  const base = monitoringValues({ ...readings, temperatureC: 34, turbidityNtu: null });
  for (const turbidityNtu of [0, 55, 100, 110, 1000]) {
    const values = monitoringValues({ ...readings, temperatureC: 34, turbidityNtu });
    assert.deepEqual(values, base);
    assert.equal(monitoringStatuses(values, null).turbidity, null);
    const result = analyzeSensorSuitability([tilapia], values, null);
    assert.equal(result.measured, 3);
    assert.deepEqual(result.missing, ['turbidity']);
    assert.equal(result.matches[0].percentage, 67);
  }
});

test('critical measured DO blocks ranking; out-of-domain and provisional values cannot block', () => {
  const blocked = analyzeSensorSuitability([tilapia], monitoringValues({ ...readings, dissolvedOxygen: 2 }), null);
  assert.deepEqual(blocked.critical, ['dissolvedOxygen']);
  assert.deepEqual(blocked.matches, []);
  const pending = { warningFrom: 25, criticalAbove: 100, approval: 'pending' } as const;
  const values = monitoringValues({ ...readings, ph: 15, turbidityNtu: 200 });
  assert.deepEqual(analyzeSensorSuitability([tilapia], values, pending).critical, []);
  assert.deepEqual(analyzeSensorSuitability([tilapia], values, { ...pending, approval: 'approved' }).critical, []);
});

test('highest match uses the existing distance tie-break, not percentage alone', () => {
  const values = monitoringValues({ ...readings, ph: 8.75, temperatureC: 34 });
  const narrower = { ...tilapia, ranges: { ...tilapia.ranges, temperature: [25, 30] as [number, number] } };
  const result = analyzeSensorSuitability([narrower, bangus], values, null);
  assert.deepEqual(result.matches.map(row => [row.fish.id, row.rank, row.percentage]), [['bangus', 1, 33], ['tilapia', 2, 33]]);
});

test('no valid scored measurements cannot produce a fish result', () => {
  const values = monitoringValues({ ph: 15, temperatureC: 70, dissolvedOxygen: null, turbidityNtu: 40 });
  const result = analyzeSensorSuitability(fishDatabase, values, null);
  assert.equal(result.measured, 0);
  assert.deepEqual(result.matches, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSensorSamples, sensorConnectionState, sensorFreshUntil, sensorTurbidityValue } from './sensorDisplay';

test('legacy numeric sensor NTU cannot be used as calibrated input during review', () => {
  for (const value of [0, 55, 100, 133.25, 1000]) assert.equal(sensorTurbidityValue({ turbidityNtu: value }), null);
});

test('freshness uses sample and receipt times; no timestamp is not a live measurement', () => {
  const now = Date.parse('2026-11-22T08:00:00Z');
  const at = (age: number) => new Date(now - age).toISOString();
  const reading = { recordedAt: at(0), sampledAt: at(0), receivedAt: at(0) };
  assert.equal(sensorConnectionState(null, now), 'offline');
  assert.equal(sensorConnectionState(reading, now), 'live');
  assert.equal(sensorConnectionState({ ...reading, sampledAt: at(15_000) }, now), 'stale');
  assert.equal(sensorConnectionState({ ...reading, sampledAt: at(60_000) }, now), 'offline');
  assert.equal(sensorConnectionState({ ...reading, receivedAt: at(60_000) }, now), 'offline');
  assert.equal(sensorConnectionState({ ...reading, sampledAt: null }, now), 'offline');
  assert.equal(sensorConnectionState({ ...reading, sampledAt: 'invalid' }, now), 'offline');
});

test('live chart sorts by measurement time rather than upload ID', () => {
  const values = [{ id: 3, recordedAt: '2026-11-22T08:00:03Z' }, { id: 4, recordedAt: '2026-11-22T08:00:00Z' }, { id: 2, recordedAt: '2026-11-22T08:00:03Z' }];
  assert.deepEqual(values.sort(compareSensorSamples).map(item => item.id), [4, 2, 3]);
});

test('freshness expires exactly 15 seconds after the earlier timestamp', () => {
  const t = Date.parse('2026-11-22T08:00:00Z');
  const sample = { recordedAt: new Date(t + 1000).toISOString(), sampledAt: new Date(t).toISOString() };
  assert.equal(sensorFreshUntil(sample), t + 15_000);
  assert.equal(sensorConnectionState(sample, t + 14_999), 'live');
  assert.equal(sensorConnectionState(sample, t + 15_000), 'stale');
  assert.equal(sensorFreshUntil({ ...sample, sampledAt: null }), null);
});
test('raw voltage and flagged approximations cannot produce NTU', () => {
  const rawUpload = { turbidityNtu: null, voltage: 1.757 };
  assert.equal(sensorTurbidityValue(rawUpload), null);
  assert.equal(sensorTurbidityValue({ turbidityNtu: 55.01, turbidityEstimated: true }), null);
});

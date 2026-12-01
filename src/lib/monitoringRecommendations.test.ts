import assert from 'node:assert/strict';
import test from 'node:test';
import { liveSensorRecommendations, monitoringAssessment } from './monitoringRecommendations';

const sample = '2026-11-22T08:00:00Z';
const now = Date.parse(sample) + 5_000;
const snapshot = { sampledAt: sample, recordedAt: sample, receivedAt: sample, ph: 5, temperatureC: 35, turbidityNtu: 210 };

test('live recommendations show only valid assessed parameters and stay empty without them', () => {
  assert.deepEqual(liveSensorRecommendations(snapshot, now).map(({ parameter }) => parameter), ['ph', 'temperature']);
  assert.deepEqual(liveSensorRecommendations({ ...snapshot, ph: 15, temperatureC: null }, now), []);
  assert.deepEqual(liveSensorRecommendations(snapshot, Date.parse(sample) + 15_000), []);
  assert.deepEqual(liveSensorRecommendations(null, now), []);
});

test('pH and temperature retain alert ordering while turbidity is pending', () => {
  assert.deepEqual(monitoringAssessment(snapshot, now).map(({ parameter, state }) => [parameter, state]), [
    ['ph', 'critical'], ['temperature', 'warning'], ['dissolvedOxygen', 'missing'], ['turbidity', 'not-assessed']
  ]);
});

test('absent, stale, offline, delayed uploads, and unknown timestamps never become live', () => {
  assert.deepEqual(monitoringAssessment(null, now), []);
  assert.deepEqual(monitoringAssessment(snapshot, Date.parse(sample) + 15_000), []);
  assert.deepEqual(monitoringAssessment(snapshot, Date.parse(sample) + 60_000), []);
  assert.deepEqual(monitoringAssessment({ ...snapshot, receivedAt: new Date(now + 16_000).toISOString() }, now + 16_000), []);
  assert.deepEqual(monitoringAssessment({ ...snapshot, sampledAt: null }, now), []);
  assert.deepEqual(monitoringAssessment({ ...snapshot, sampledAt: 'invalid' }, now), []);
});

test('missing, uncalibrated and invalid values cannot trigger guidance; normal remains partial', () => {
  const readings = { ...snapshot, ph: 15, temperatureC: 27, turbidityNtu: null, rawValue: 2500 };
  assert.deepEqual(monitoringAssessment(readings, now).map(({ parameter, state }) => [parameter, state]), [
    ['ph', 'unverified'], ['dissolvedOxygen', 'missing'], ['turbidity', 'missing'], ['temperature', 'safe']
  ]);
  const future = new Date(now + 6_000).toISOString();
  assert.ok(monitoringAssessment({ ...snapshot, sampledAt: future }, now).every(item => item.state === 'stale' || item.state === 'missing'));
});

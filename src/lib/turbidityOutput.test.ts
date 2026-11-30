import test from 'node:test';
import assert from 'node:assert/strict';
import { sensorTurbidityText, serialReferenceNtu, turbidityOutput } from './turbidityOutput';

test('dashboard reference matches the ESP32 serial reading and rounding', () => {
  for (const [volts, ntu] of [[0.5, 110], [1.089, 84.23], [1.101, 83.71], [1.628, 60.65], [1.698, 57.59], [2.5, 22.5]]) {
    assert.equal(serialReferenceNtu(volts), ntu);
  }
  for (const voltage of [undefined, null, NaN, Infinity, -0.01, 3.3, 3.31]) {
    assert.equal(serialReferenceNtu(voltage), null);
  }
});

test('reference conversion for the recorded sample voltages and live screenshot', () => {
  for (const [volts, ntu] of [[0.951, 90.27], [0.959, 89.92], [0.967, 89.57], [1.296, 75.18], [1.859, 50.54], [2.007, 44.07], [2.017, 43.63], [2.019, 43.54]]) {
    assert.equal(serialReferenceNtu(volts), ntu);
  }
});

test('only verified NTU is shown as NTU, including zero', () => {
  assert.equal(turbidityOutput(0, 1.628, 2000), '0 NTU');
  assert.equal(turbidityOutput(40, 1.628, 2000), '40 NTU');
  assert.equal(turbidityOutput(60.65, 1.628, 2000, true), '1.628 V');
  assert.equal(turbidityOutput(60.65, null, null, true), '\u2014');
});

test('sensor previews show the approximate value and its monitoring band at the existing thresholds', () => {
  assert.equal(sensorTurbidityText(0), '0.00 NTU · Safe');
  assert.equal(sensorTurbidityText(55), '55.00 NTU · Safe');
  assert.equal(sensorTurbidityText(55.01), '55.01 NTU · Warning');
  assert.equal(sensorTurbidityText(100), '100.00 NTU · Warning');
  assert.equal(sensorTurbidityText(100.01), '100.01 NTU · Critical');
  assert.equal(sensorTurbidityText(74.34, true), '74.34 NTU · Babala');
});

test('raw sensor data stays in volts or ADC counts', () => {
  assert.equal(turbidityOutput(null, 1.628, 2000), '1.628 V');
  assert.equal(turbidityOutput(null, 0, 0), '0.000 V');
  assert.equal(turbidityOutput(null, 3.3, 3900), '3.300 V');
  assert.equal(turbidityOutput(null, -0.01, 3900), '3900 ADC');
  assert.equal(turbidityOutput(null, null, 0), '0 ADC');
  assert.equal(turbidityOutput(null, Infinity, 5000), '\u2014');
  assert.equal(turbidityOutput(null, null, null), '\u2014');
});

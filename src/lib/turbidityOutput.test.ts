import test from 'node:test';
import assert from 'node:assert/strict';
import { turbidityOutput } from './turbidityOutput';

test('only verified NTU is shown as NTU, including zero', () => {
  assert.equal(turbidityOutput(0, 1.628, 2000), '0 NTU');
  assert.equal(turbidityOutput(40, 1.628, 2000), '40 NTU');
  assert.equal(turbidityOutput(60.65, 1.628, 2000, true), '1.628 V');
  assert.equal(turbidityOutput(60.65, null, null, true), '\u2014');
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

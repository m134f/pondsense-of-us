import { chartValue } from './waterGuidelines';
import { classifyTurbidity, proposedTurbidityRule, turbidityStatusLabel } from './turbidityAlert';

export function serialReferenceNtu(voltage: number | null | undefined): number | null {
  if (typeof voltage !== 'number' || !Number.isFinite(voltage) || voltage < 0 || voltage > 3.3) return null;
  // Match the ESP32 serial reference curve and its rounding from whole millivolts.
  const scaled = 105500 - 35 * Math.round(voltage * 1000);
  return scaled < 0 ? null : Math.floor((scaled + 4) / 8) / 100;
}

export function sensorTurbidityDisplay(ntu: number | null | undefined, voltage: number | null | undefined, estimated = false) {
  const stored = chartValue('turbidity', ntu, estimated);
  const value = stored ?? serialReferenceNtu(voltage);
  return { value, fromVoltage: stored === null && value !== null,
    status: classifyTurbidity(value, 'uncalibrated', proposedTurbidityRule, 'preview') };
}

export function unverifiedTurbidityLabel(tl = false) {
  return tl ? 'Hindi beripikado ang NTU' : 'NTU not verified';
}

export function sensorTurbidityText(value: number, tl = false) {
  const status = classifyTurbidity(value, 'uncalibrated', proposedTurbidityRule, 'preview');
  return `~${value.toFixed(2)} NTU · ${turbidityStatusLabel(status, tl)} · ${unverifiedTurbidityLabel(tl)}`;
}

export function turbidityOutput(ntu: number | null | undefined, voltage: number | null | undefined, raw: number | null | undefined, estimated = false) {
  const saved = chartValue('turbidity', ntu, estimated);
  if (saved !== null) return `${saved} NTU`;
  if (typeof voltage === 'number' && Number.isFinite(voltage) && voltage >= 0 && voltage <= 3.3) return `${voltage.toFixed(3)} V`;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 4095) return `${raw} ADC`;
  return '\u2014';
}

import { chartValue } from './waterGuidelines';

export function turbidityOutput(ntu: number | null | undefined, voltage: number | null | undefined, raw: number | null | undefined, estimated = false) {
  const saved = chartValue('turbidity', ntu, estimated);
  if (saved !== null) return `${saved} NTU`;
  if (typeof voltage === 'number' && Number.isFinite(voltage) && voltage >= 0 && voltage <= 3.3) return `${voltage.toFixed(3)} V`;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 4095) return `${raw} ADC`;
  return '\u2014';
}

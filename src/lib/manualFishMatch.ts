import { activeSpecies } from '../data/fish';
import type { FishSpecies, WaterParams } from '../types';
import { manualAnalysisReadings } from './manualValidation';
import { measuredStatus } from './measurementStatus';
import { rankPartialFish } from './partialFish';

export function manualFishMatch(values: Partial<Record<keyof WaterParams, number | null>>, fish: FishSpecies[]) {
  const readings = manualAnalysisReadings(values);
  const measured = Object.keys(readings).length;
  const critical = measuredStatus(readings) === 'critical';
  const rows = measured && !critical ? rankPartialFish(
    fish.filter(profile => activeSpecies.some(species => species.id === profile.id)), readings
  ).map(row => ({
    ...row,
    percentage: row.checks.some(check => check.result === 'unknown') ? null : Math.round(100 * row.matches.length / measured)
  })).sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1) || a.fish.name.localeCompare(b.fish.name)) : [];
  const best = rows[0]?.percentage ?? null;
  const leaders = best !== null && best > 0 ? rows.filter(row => row.percentage === best) : [];
  return { measured, critical, rows, best, leaders };
}

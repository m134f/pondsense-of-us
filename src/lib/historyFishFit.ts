import { activeSpecies } from '../data/fish';
import type { FishSpecies, SessionRecord } from '../types';
import { rankPartialFish } from './partialFish';
import { chartValue } from './waterGuidelines';
import { sensorTurbidityValue } from './sensorDisplay';

export function historyAssessmentTurbidity(row: SessionRecord) {
  return row.inputMode === 'manual'
    ? chartValue('turbidity', row.turbidity, row.turbidityEstimated)
    : sensorTurbidityValue({ turbidityNtu: row.turbidity, turbidityEstimated: row.turbidityEstimated });
}

export function historyFishFit(row: SessionRecord, profiles: FishSpecies[]) {
  const ranked = rankPartialFish(
    profiles.filter(fish => activeSpecies.some(species => species.id === fish.id)),
    {
      ph: chartValue('ph', row.ph),
      temperature: chartValue('temperature', row.temperature),
      dissolvedOxygen: chartValue('dissolvedOxygen', row.dissolvedOxygen),
      turbidity: historyAssessmentTurbidity(row)
    }
  );
  const first = ranked[0];
  if (!first || !first.checks.length) return null;
  const leaders = ranked.filter(item => item.matches.length === first.matches.length && Math.abs(item.distance - first.distance) < 0.000001);
  return {
    fish: leaders.map(item => item.fish.name).join(', '),
    fit: `${first.matches.length}/${first.checks.length}`,
    hasMatch: first.matches.length > 0
  };
}

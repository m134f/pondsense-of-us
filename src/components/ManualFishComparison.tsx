import { AlertTriangle, ChevronDown } from 'lucide-react';
import { manualFishMatch } from '../lib/manualFishMatch';
import type { FishSpecies, WaterParams } from '../types';
import { sensorActionName } from './SensorActionCard';

export function ManualFishComparison({ values, fish, lang }: { values: Partial<WaterParams>; fish: FishSpecies[]; lang: 'en' | 'tl' }) {
  const tl = lang === 'tl';
  const { measured, critical, rows, best, leaders } = manualFishMatch(values, fish);
  const noMatch = best === 0;
  return <section className="analysis-comparison card manual-ranking h-fit min-w-0 p-4 sm:p-5" aria-labelledby="manual-ranking-heading">
    <h2 id="manual-ranking-heading" className="text-lg font-bold">{tl ? 'Paunang Tugma ng Isda' : 'Preliminary Fish Match'}</h2>
    {critical ? <div className="dashboard-fish-note" data-tone="critical" role="status">
      <strong>{tl ? 'Walang rekomendasyong mag-stock' : 'No stocking recommendation'}</strong>
      <span>{tl ? 'May kritikal na sukat sa manual test.' : 'A manual reading is Critical.'}</span>
    </div> : <>
      {noMatch && <div className="manual-ranking-note text-sm text-slate-600">
        <AlertTriangle size={16} aria-hidden="true" />
        <p className="font-semibold">{tl ? 'Walang tugma sa mga nasukat' : 'No match on measured parameters'}</p>
      </div>}
      {leaders.length > 1 && <p className="manual-ranking-note text-sm font-semibold text-slate-700">
        {tl ? 'Tabla sa unang puwesto' : 'Tied for top match'}: {leaders.map(row => row.fish.name).join(', ')}
      </p>}
      {!rows.length && <p className="text-sm text-slate-600">{tl ? 'Walang maihahambing na species.' : 'No species available for comparison.'}</p>}
      <div className="manual-fish-list">{rows.map(item => {
        const fit = item.percentage === null ? 'unknown' : item.percentage === 100 ? 'measured' : item.percentage > 0 ? 'partial' : 'none';
        const count = tl ? `${item.matches.length} sa ${measured} sukat ang pasok` : `${item.matches.length} of ${measured} measurements in range`;
        return <details key={item.fish.id} className="manual-fish-row manual-disclosure">
          <summary>
            <strong className="manual-fish-name">{item.fish.name}</strong>
            <span className="manual-fish-fit" data-fit={fit}>{item.percentage === null ? (tl ? 'Walang score' : 'Not scored') : `${item.percentage}%`}</span>
            <ChevronDown size={17} className="manual-disclosure-chevron" aria-hidden="true" />
            {item.percentage !== null && <progress className="manual-fish-progress" data-fit={fit} max={100} value={item.percentage}
              aria-label={tl ? `Tugma ng ${item.fish.name}` : `${item.fish.name} match`} />}
            <span className="manual-fish-count">{item.percentage === null ? (tl ? 'Kulang ang saklaw' : 'Missing configured range') : count}</span>
          </summary>
          <div className="manual-disclosure-content text-sm">
            <dl className="space-y-1">{item.checks.map(check => {
              const unit = check.key === 'temperature' ? ' \u00b0C' : '';
              return <div key={check.key} className="flex flex-wrap justify-between gap-x-2">
                <dt className="font-medium">{sensorActionName(check.key, lang)}: {check.value}{unit}</dt>
                <dd className="text-slate-700">{check.result === 'unknown' ? (tl ? 'Walang beripikadong saklaw' : 'No verified range')
                  : <>{check.result === 'within' ? (tl ? 'Pasok sa saklaw' : 'Within range') : (tl ? 'Labas sa saklaw' : 'Outside range')} ({check.min}{'\u2013'}{check.max}{unit})</>}</dd>
              </div>;
            })}</dl>
          </div>
        </details>;
      })}</div>
      <p className="manual-summary-note text-sm text-slate-600">{tl ? 'Paunang tugma lamang. Hindi ito rekomendasyong mag-stock.' : 'Preliminary match only. Not a stocking recommendation.'}</p>
    </>}
  </section>;
}

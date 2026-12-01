import { useState } from 'react';
import { activeSpecies, speciesId } from '../data/fish';
import { AdminBadge, AdminHeading, AdminLoad, AdminRefresh, useAdminResource } from './AdminControls';

type Fish = { id: string | number; name: string; validationPending?: boolean } & Record<string, unknown>;
const ranges = [
  { label: 'pH', min: 'optimal_ph_min', max: 'optimal_ph_max' },
  { label: 'Temperature (\u00b0C)', min: 'optimal_temp_min', max: 'optimal_temp_max' },
  { label: 'Dissolved Oxygen (mg/L)', min: 'optimal_do_min', max: 'optimal_do_max' },
  { label: 'Turbidity (NTU)', min: 'optimal_turb_min', max: 'optimal_turb_max' }
] as const;

function rangeValue(value: unknown) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
    (typeof value === 'string' && !value.trim()) || !Number.isFinite(Number(value))) return 'Not set';
  return String(Number(value));
}

export function AdminFishRanges() {
  const resource = useAdminResource<{ fish: Fish[] }>('/api/admin/thresholds');
  const [selected, setSelected] = useState<string>(activeSpecies[0].id);
  const species = activeSpecies.find(fish => fish.id === selected);
  const fish = resource.data?.fish.find(row => speciesId(row.name) === selected);
  const configured = fish && Number.isSafeInteger(Number(fish.id)) && Number(fish.id) > 0;
  const label = (name: string) => name === 'Bangus (Milkfish)' ? 'Bangus' : name;
  return <>
    <AdminHeading title="Fish Suitability Ranges" caption="Read-only reference for species matching. Separate from Class C guidelines and SMS alert rules.">
      <AdminRefresh busy={resource.busy} refresh={resource.refresh} />
    </AdminHeading>
    <label className="admin-species-select">Fish species
      <select aria-label="Fish species" value={selected} onChange={event => setSelected(event.target.value)}>
        {activeSpecies.map(item => <option key={item.id} value={item.id}>{label(item.name)}</option>)}
      </select>
    </label>
    <AdminLoad resource={resource} />
    {resource.data && <section className="admin-panel">
      <header className="admin-section-heading">
        <h2>{fish?.name ?? species?.name ?? 'Fish ranges'}</h2>
        {fish?.validationPending && <AdminBadge tone="warning">Validation pending</AdminBadge>}
      </header>
      {fish && configured ? <dl className="admin-range-grid">
        {ranges.map(range => <div key={range.label}>
          <dt>{range.label}</dt><dd>Min: {rangeValue(fish[range.min])}</dd><dd>Max: {rangeValue(fish[range.max])}</dd>
        </div>)}
      </dl> : <p className="admin-muted">No configured ranges for this species.</p>}
    </section>}
  </>;
}

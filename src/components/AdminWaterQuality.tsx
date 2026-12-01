import { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleMinus, Droplet, FileText, Radio, Search, TriangleAlert } from 'lucide-react';
import type { FarmerWaterReport } from '../lib/farmerWaterQuality';
import { assessmentIsOutdated } from '../lib/farmerWaterQuality';
import { manilaDay, resolveHistoryRange, shiftHistoryDay, type HistoryPeriod, type HistoryRange } from '../lib/historyDates';
import { AdminBadge, AdminLoad, AdminTable, adminTime, type useAdminResource } from './AdminControls';

const statuses = [
  { key: 'safe', label: 'Safe', tone: 'good', Icon: CircleCheck },
  { key: 'warning', label: 'Warning', tone: 'warning', Icon: CircleAlert },
  { key: 'critical', label: 'Critical', tone: 'danger', Icon: TriangleAlert },
  { key: 'noData', label: 'No Data', tone: 'neutral', Icon: CircleMinus }
] as const;
const pageSize = 5;
type DateFilter = HistoryPeriod | 'date' | 'yesterday';
const dateFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' });
const formatDay = (day: string) => dateFormat.format(new Date(`${day}T00:00:00+08:00`));

export function AdminWaterQuality({ resource, range, onRangeChange }: {
  resource: ReturnType<typeof useAdminResource<FarmerWaterReport>>;
  range: HistoryRange | null;
  onRangeChange: (range: HistoryRange | null) => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [draft, setDraft] = useState<HistoryRange>({ from: '', to: '' });
  const [now, setNow] = useState(Date.now);
  const today = manilaDay(new Date(now));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (dateFilter === 'date' || dateFilter === 'custom') return;
    const yesterday = shiftHistoryDay(today, -1);
    const next = dateFilter === 'yesterday' ? { from: yesterday, to: yesterday }
      : resolveHistoryRange(dateFilter, today, draft);
    onRangeChange(next);
    setPage(1);
  }, [dateFilter, today, onRangeChange, draft]);

  const returnedRange = resource.data?.range;
  const rangeMatches = range ? returnedRange?.from === range.from && returnedRange.to === range.to : !returnedRange;
  const report = rangeMatches ? resource.data : null;
  const dateCaption = range ? range.from === range.to ? formatDay(range.from) : `${formatDay(range.from)} to ${formatDay(range.to)}` : 'All dates';
  const customRange = resolveHistoryRange('custom', today, dateFilter === 'date' ? { from: draft.from, to: draft.from } : draft);
  const canApply = customRange !== null && customRange.to <= today;
  const rangeError = resource.data && !rangeMatches ? 'Could not load records for the selected dates.' : resource.error;
  const query = search.trim().toLowerCase();
  const matching = report?.farmers.filter(row =>
    (!query || [row.name, row.fishpenName].some(value => value?.toLowerCase().includes(query))) &&
    (statusFilter === 'all' || statusFilter === (row.latest?.status ?? 'noData')) &&
    (sourceFilter === 'all' || sourceFilter === row.latest?.source)
  ).sort((a, b) => (b.latest?.assessedAt ?? '').localeCompare(a.latest?.assessedAt ?? '')) ?? [];
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const visible = matching.slice(start, start + pageSize);
  const empty = report?.farmers.length ? 'No farmer records match these filters.' : 'No farmer accounts yet.';
  const assessment = ({ latest, counts }: FarmerWaterReport['farmers'][number]) => {
    const { tone, label } = statuses.find(item => item.key === (latest?.status ?? 'noData'))!;
    const SourceIcon = latest?.source === 'sensor' ? Radio : FileText;
    return {
      source: latest ? <span className="admin-quality-source" data-source={latest.source}><SourceIcon size={15} aria-hidden="true" />{latest.source === 'sensor' ? 'Sensor' : 'Manual (preliminary)'}</span> : 'None',
      status: <div className="admin-quality-status"><AdminBadge tone={tone}>{latest?.source === 'manual' && latest.status === 'safe' ? 'Measured values in range' : label}</AdminBadge>
        {latest && assessmentIsOutdated(latest, now) && <AdminBadge>Outdated</AdminBadge>}
      </div>,
      counts: <div className="admin-quality-counts">
        {statuses.map(({ key: kind, label: statusLabel, tone: countTone }) => kind !== 'noData' &&
          <AdminBadge key={kind} tone={countTone}>{statusLabel} {counts[kind].toLocaleString('en-PH')}</AdminBadge>)}
      </div>,
      time: latest ? <time dateTime={latest.assessedAt}>{adminTime(latest.assessedAt)}</time> : range ? 'Not assessed in this period' : 'Not assessed'
    };
  };

  return <section className="admin-quality" aria-labelledby="farmer-quality-heading">
    <header className="admin-quality-heading">
      <div>
        <h2 id="farmer-quality-heading"><Droplet size={20} aria-hidden="true" /> Farmer Water Quality Records</h2>
        <p className="admin-muted">Statuses reflect measured values only. Manual assessments are preliminary and do not confirm overall water safety.</p>
      </div>
      {report && <p className="admin-muted">Last updated: <time dateTime={report.updatedAt}>{adminTime(report.updatedAt)}</time></p>}
    </header>
    <div className="admin-quality-filters">
        <div className="admin-quality-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search farmer or fishpen" placeholder="Search farmer or fishpen" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select aria-label="Filter by water quality status" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="all">All statuses</option>
          {statuses.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Filter by assessment source" value={sourceFilter} onChange={e => { setSourceFilter(e.target.value); setPage(1); }}>
          <option value="all">All sources</option><option value="sensor">Sensor</option><option value="manual">Manual</option>
        </select>
        <select aria-label="Filter by date" value={dateFilter} onChange={event => {
          const next = event.target.value as DateFilter;
          if (next === 'date' || next === 'custom') setDraft(range ?? { from: today, to: today });
          setDateFilter(next);
        }}>
          <option value="all">All dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option>
          <option value="week">Last 7 days</option><option value="month">Last 30 days</option>
          <option value="date">Specific date</option><option value="custom">Date range</option>
        </select>
    </div>
    {(dateFilter === 'date' || dateFilter === 'custom') && <form className="admin-quality-date-fields" onSubmit={event => {
      event.preventDefault();
      if (canApply) { onRangeChange(customRange); setPage(1); }
    }}>
      <label>{dateFilter === 'date' ? 'Assessment date (PHT)' : 'From (PHT)'}
        <input type="date" required max={today} value={draft.from} onChange={event => setDraft(previous => ({ ...previous, from: event.target.value }))} />
      </label>
      {dateFilter === 'custom' && <label>To (PHT)
        <input type="date" required min={draft.from || undefined} max={today} value={draft.to} onChange={event => setDraft(previous => ({ ...previous, to: event.target.value }))} />
      </label>}
      <button type="submit" className="soft-button" disabled={!canApply}>Apply dates</button>
    </form>}
    {range && <p className="admin-muted">Assessment dates: {dateCaption} (PHT)</p>}
    <AdminLoad resource={{ ...resource, data: report, error: rangeError }} />
    {report && <>
      <dl className="admin-quality-totals" aria-label={range ? 'Farmer statuses in selected dates' : 'Farmer statuses for all dates'}>
        {statuses.map(({ key, label, tone, Icon }) => <div key={key} data-tone={tone}>
          <dt><Icon size={17} aria-hidden="true" /> {label}</dt>
          <dd>{report.totals[key].toLocaleString('en-PH')}</dd>
        </div>)}
      </dl>
      {!visible.length ? <p className="admin-empty">{empty}</p> : <>
        <div className="admin-quality-desktop">
          <AdminTable label="Farmer water quality records"
            headings={['Farmer', 'Current fishpen', 'Source', 'Latest measured status', 'Assessments', 'Last assessment (PHT)']}
            empty={empty}
            rows={visible.map(row => {
              const a = assessment(row);
              return { id: row.id, cells: [<strong>{row.name}</strong>, row.fishpenName || 'Unassigned', a.source, a.status, a.counts, a.time] };
            })} />
        </div>
        <ul className="admin-quality-mobile" aria-label="Farmer water quality records">
          {visible.map(row => {
            const a = assessment(row);
            return <li key={row.id}>
              <h3>{row.fishpenName || 'Unassigned fishpen'}</h3>
              <p className="admin-muted">{row.name}</p>
              {a.status}
              <p className="admin-muted">{a.time}</p>
              <details>
                <summary>Assessment details <ChevronDown size={16} aria-hidden="true" /></summary>
                <dl><div><dt>Source</dt><dd>{a.source}</dd></div><div><dt>Assessments</dt><dd>{a.counts}</dd></div></dl>
              </details>
            </li>;
          })}
        </ul>
      </>}
      {matching.length > 0 && <footer className="admin-quality-footer">
        <p className="admin-muted" role="status">Showing {start + 1} to {start + visible.length} of {matching.length} farmers</p>
        {pageCount > 1 && <nav className="admin-quality-pagination" aria-label="Farmer records pagination">
          <button type="button" className="soft-button admin-icon-button" disabled={currentPage === 1} aria-label="Previous page" title="Previous page" onClick={() => setPage(currentPage - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
          <span className="admin-muted">Page {currentPage} of {pageCount}</span>
          <button type="button" className="soft-button admin-icon-button" disabled={currentPage === pageCount} aria-label="Next page" title="Next page" onClick={() => setPage(currentPage + 1)}><ChevronRight size={18} aria-hidden="true" /></button>
        </nav>}
      </footer>}
    </>}
  </section>;
}

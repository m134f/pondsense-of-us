import { useRef, useState } from 'react';
import { ArrowLeftRight, ChevronRight, Cpu, KeyRound, Plus, Settings, Unlink2 } from 'lucide-react';
import { apiJson } from '../lib/api';
import { confirmAction, showErrorToast } from '../lib/actionAlerts';
import { AdminBadge, AdminDetails, AdminLoad, DeviceKeyOnce, adminTime, useAdminResource } from './AdminControls';

export type HardwareRow = {
  id: number; chipId: string; name: string; farmer: string | null; fishpen: string | null;
  assignmentId: string | null; fishpenId?: number | null; lastUpload: string | null; credentialDeviceId: number; active: number;
  status: 'Online' | 'Offline' | 'Never Connected' | 'Unassigned' | 'Paused';
};
export type HardwareInventory = { hardware: HardwareRow[]; uploadsEnabled: boolean };
type Target = { ownerId: number; farmer: string; fishpenId: number; fishpen: string };
type IssuedKey = { hardwareId: number; deviceKey: string };

export function MonitoringDevice({ resource }: { resource: ReturnType<typeof useAdminResource<HardwareInventory>> }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [registering, setRegistering] = useState(false);
  const [assigning, setAssigning] = useState<HardwareRow | null>(null);
  const [key, setKey] = useState<(IssuedKey & { notice: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const devices = resource.data?.hardware ?? [];
  const board = devices.find(row => row.id === selectedId) ?? devices.find(row => row.active && row.assignmentId)
    ?? devices.find(row => row.active) ?? devices[0];
  const status = resource.error ? 'Unavailable' : board?.status;
  async function change(row: HardwareRow, action: 'unassign' | 'key', source: HTMLElement) {
    if (busy) return;
    const unassign = action === 'unassign';
    const assignment = row.farmer ? `Assigned to ${row.farmer}${row.fishpen ? ` / ${row.fishpen}` : ''}.` : 'No farmer assigned.';
    setBusy(true);
    try {
      if (!await confirmAction({
        source, title: unassign ? `Unassign ${row.name}?` : `Replace the key for ${row.name}?`,
        text: `${assignment}\n${unassign ? 'Uploads stop until the board is assigned again.' : 'The current key stops working. Update the ESP32 with the new key to resume uploads.'}`,
        label: unassign ? 'Unassign hardware' : 'Replace key', danger: true
      })) return;
      setMessage('');
      const result = await apiJson<IssuedKey>(`/api/admin/hardware/${row.id}/${action}`, {
        method: 'POST', body: JSON.stringify(unassign ? { assignmentId: row.assignmentId } : {})
      });
      if (result.error || (!unassign && !result.data?.deviceKey)) {
        const text = unassign ? 'Hardware unassignment not confirmed.' : 'Key replacement not confirmed.';
        setMessage(result.error || text);
        void showErrorToast(text);
      } else if (result.data?.deviceKey) {
        setKey({ ...result.data, notice: 'Hardware key replaced.' });
      } else {
        setMessage('Hardware unassigned.');
      }
      void resource.refresh();
    } finally { setBusy(false); }
  }
  return <section className="admin-panel admin-monitoring-device" aria-labelledby="monitoring-device-title">
    <header className="admin-section-heading">
      <div className="admin-monitoring-title">
        <Cpu size={22} aria-hidden="true" />
        <div><h2 id="monitoring-device-title">Monitoring Device</h2>
          <p className="admin-muted">{board?.name ?? 'ESP32 Water Quality Monitor'}</p></div>
      </div>
      {status && <AdminBadge tone={status === 'Online' ? 'good' : ['Offline', 'Paused'].includes(status) ? 'warning' : 'neutral'}>{status}</AdminBadge>}
    </header>
    {message && <p className="admin-muted" role="status">{message}</p>}
    {resource.data?.uploadsEnabled === false && <p className="admin-muted">Shared uploads are paused.</p>}
    <AdminLoad resource={resource} />
    {devices.length > 1 && <label className="admin-monitoring-picker">Registered device
      <select value={board?.id ?? ''} onChange={event => { setSelectedId(Number(event.target.value)); setMessage(''); }}>
        {devices.map(row => <option key={row.id} value={row.id}>{row.name} (#{row.id})</option>)}
      </select>
    </label>}
    {board ? <dl className="admin-monitoring-facts">
        <div><dt>Assigned farmer</dt><dd>{board.farmer ?? 'Unassigned'}</dd></div>
        <div><dt>Assigned fishpen</dt><dd>{board.fishpen ?? 'Unassigned'}</dd></div>
        <div><dt>Last successful upload</dt><dd>{board.lastUpload && adminTime(board.lastUpload)
          ? <time dateTime={board.lastUpload}>{adminTime(board.lastUpload)}</time> : 'None for current assignment'}</dd></div>
        <div><dt>Registered hardware</dt><dd>{devices.length} {devices.length === 1 ? 'device' : 'devices'}</dd></div>
    </dl> : resource.data && <p className="admin-empty">No monitoring device registered.</p>}
    {resource.data && <div className="admin-monitoring-footer">
      {board && <div className="admin-actions admin-monitoring-actions">
        <button type="button" className="primary-button" disabled={busy || !!resource.error || !board.active} onClick={() => { setMessage(''); setAssigning(board); }}>
          <ArrowLeftRight size={16} aria-hidden="true" /> {board.assignmentId ? 'Change Assignment' : 'Assign Device'}
        </button>
      </div>}
      <details className="admin-monitoring-advanced">
        <summary><Settings size={16} aria-hidden="true" /> Advanced Device Settings <ChevronRight size={16} aria-hidden="true" /></summary>
        {board && <p className="admin-muted">ESP32 Hardware ID: <code>{board.chipId}</code></p>}
        <div className="admin-actions">
          <button type="button" className="soft-button" disabled={busy || !!resource.error} onClick={() => { setMessage(''); setRegistering(true); }}>
            <Plus size={16} aria-hidden="true" /> Register Hardware
          </button>
          {board && <button type="button" className="soft-button" disabled={busy || !!resource.error} onClick={event => void change(board, 'key', event.currentTarget)}>
            <KeyRound size={15} aria-hidden="true" /> Replace Key
          </button>}
          {board?.assignmentId && <button type="button" className="soft-button admin-danger-button" disabled={busy || !!resource.error} onClick={event => void change(board, 'unassign', event.currentTarget)}>
            <Unlink2 size={15} aria-hidden="true" /> Unassign Hardware
          </button>}
        </div>
      </details>
    </div>}
    {registering && <Registration allowAdoption={resource.data?.uploadsEnabled === true} close={() => setRegistering(false)} onSave={issued => {
      setRegistering(false); setSelectedId(issued.hardwareId);
      if (issued.deviceKey) setKey({ ...issued, notice: 'Hardware registered.' });
      else setMessage('Existing board registered. Its key is unchanged.');
      void resource.refresh();
    }} />}
    {assigning && <Assignment row={assigning} close={() => setAssigning(null)} onSave={() => {
      setAssigning(null); setMessage(resource.data?.uploadsEnabled === false
        ? 'Assignment saved. Shared uploads are paused.' : 'Hardware assigned. Waiting for its first upload at this fishpen.'); void resource.refresh();
    }} />}
    {key && <AdminDetails title="One-time hardware key" close={() => setKey(null)}>
      <p className="admin-muted" role="status">{key.notice}</p><DeviceKeyOnce deviceId={key.hardwareId} value={key.deviceKey} label="Hardware" />
    </AdminDetails>}
  </section>;
}

function Registration({ allowAdoption, close, onSave }: { allowAdoption: boolean; close: () => void; onSave: (result: IssuedKey) => void }) {
  const [name, setName] = useState('');
  const [chip, setChip] = useState('');
  const [legacy, setLegacy] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <AdminDetails title="Register Hardware" close={close} locked={busy}>
    <form className="admin-form-grid" onSubmit={async event => {
      event.preventDefault(); if (busy) return; setBusy(true); setError('');
      const result = await apiJson<IssuedKey>('/api/admin/hardware', { method: 'POST', body: JSON.stringify({
        name, chipId: chip.trim(), legacyDeviceId: legacy ? Number(legacy) : undefined, verifiedPhysicalBoard: verified
      }) });
      setBusy(false);
      if (result.data?.hardwareId) onSave(result.data);
      else {
        setError(result.error || 'Registration not confirmed.');
        void showErrorToast('Hardware registration not confirmed.');
      }
    }}>
      <label>Hardware name<input required maxLength={100} disabled={busy} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>ESP32 Hardware ID<input required maxLength={12} pattern="[0-9A-Fa-f]{1,12}" autoComplete="off" spellCheck={false} disabled={busy} value={chip} onChange={event => setChip(event.target.value)} /></label>
      {allowAdoption && <label>Existing credential ID (optional)<input type="number" min="1" step="1" disabled={busy} value={legacy} onChange={event => setLegacy(event.target.value)} /></label>}
      {legacy && <label className="hardware-check"><input type="checkbox" required disabled={busy} checked={verified} onChange={event => setVerified(event.target.checked)} /> I verified this physical board against the existing credential’s upload.</label>}
      <button type="submit" className="primary-button" disabled={busy || (!!legacy && !verified)}>Register</button>
    </form>
    {error && <p role="alert" className="admin-action-error">{error}</p>}
  </AdminDetails>;
}

function Assignment({ row, close, onSave }: { row: HardwareRow; close: () => void; onSave: () => void }) {
  const targets = useAdminResource<{ fishpens: Target[] }>('/api/admin/hardware/fishpens');
  const submitting = useRef(false);
  const [selected, setSelected] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fishpens = targets.data?.fishpens.filter(pen => pen.fishpenId !== row.fishpenId) ?? [];
  return <AdminDetails title={row.assignmentId ? 'Change Assignment' : 'Assign Device'} close={close} locked={busy}>
    <AdminLoad resource={targets} />
    {row.assignmentId && <p className="admin-muted">Current assignment: {row.farmer ?? 'Unassigned'} / {row.fishpen ?? 'Unassigned'}. Previous readings and alerts stay with this fishpen.</p>}
    {targets.data && !fishpens.length && <p className="admin-empty">No other eligible fishpen is available.</p>}
    <form className="admin-form-grid" onSubmit={async event => {
      event.preventDefault();
      const pen = fishpens.find(item => String(item.fishpenId) === selected);
      if (!pen || !confirmed || submitting.current || targets.error) return;
      submitting.current = true;
      try {
        const transferring = !!row.assignmentId;
        if (!await confirmAction({
          source: (event.nativeEvent as SubmitEvent).submitter ?? event.currentTarget,
          title: transferring ? `Transfer ${row.name}?` : `Assign ${row.name}?`,
          text: [
            transferring ? `From: ${row.farmer ?? 'Unassigned farmer'} / ${row.fishpen ?? 'Unassigned fishpen'}` : 'From: Unassigned',
            `To: ${pen.farmer} / ${pen.fishpen}`,
            '',
            'New readings will go to the selected fishpen.',
            ...(transferring ? ['Previous readings and alerts stay with the previous fishpen.'] : [])
          ].join('\n'),
          label: transferring ? 'Confirm transfer' : 'Confirm assignment'
        })) return;
        setBusy(true); setError('');
        const result = await apiJson(`/api/admin/hardware/${row.id}/assign`, { method: 'POST', body: JSON.stringify({
          ownerId: pen.ownerId, fishpenId: pen.fishpenId, confirmedMoved: confirmed,
          ...(row.assignmentId ? { previousAssignmentId: row.assignmentId } : {})
        }) });
        if (!result.error) onSave();
        else { setError(result.error); void showErrorToast('Hardware assignment not confirmed.'); }
      } finally { submitting.current = false; setBusy(false); }
    }}>
      <label>Farmer and fishpen<select required disabled={busy || !targets.data} value={selected} onChange={event => { setSelected(event.target.value); setConfirmed(false); }}>
        <option value="">Select fishpen</option>
        {fishpens.map(pen => <option key={pen.fishpenId} value={pen.fishpenId}>{pen.farmer} / {pen.fishpen}</option>)}
      </select></label>
      <label className="hardware-check"><input type="checkbox" required disabled={!selected || busy} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        The board and probes are physically at this fishpen.</label>
      <button type="submit" className="primary-button" disabled={!confirmed || busy || !!targets.error}>{row.assignmentId ? 'Transfer device' : 'Activate assignment'}</button>
    </form>
    {error && <p role="alert" className="admin-action-error">{error}</p>}
  </AdminDetails>;
}

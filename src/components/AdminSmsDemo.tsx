import { useState } from 'react';
import { apiJson } from '../lib/api';
import { AdminBadge, AdminHeading, AdminLoad, adminTime, useAdminResource } from './AdminControls';

type Demo = {
  enabled: boolean; configured: boolean; storageReady: boolean; shared: boolean; productionReviewed: boolean;
  active: boolean; recipientEnding: string | null;
  assignmentMatches?: boolean | null;
  windowStatus?: 'upcoming' | 'open' | 'expired' | null;
  scope: { deviceId: number; fishpenId: number; startsAt: number; endsAt: number } | null;
  latest: { status: string; parameters: string; result: string | null; kind: string } | null;
};
const path = '/api/admin/sms-demo';

export function AdminSmsDemo() {
  const resource = useAdminResource<Demo>(path, 5000);
  const { data } = resource;
  const [checking, setChecking] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [error, setError] = useState('');
  const checkCredits = async () => {
    if (checking) return;
    setChecking(true);
    setBalance(null);
    setError('');
    try {
      const result = await apiJson<{ balance: number }>(`${path}/credits`, { method: 'POST', body: '{}' });
      if (result.error || typeof result.data?.balance !== 'number') setError(result.error || 'Could not verify iProgSMS credits.');
      else setBalance(result.data.balance);
    } finally { setChecking(false); }
  };

  const title = data?.productionReviewed === false ? 'Automatic SMS Demo' : 'Automatic Water Quality SMS';

  return <>
    <AdminHeading title={title} />
    <section className="admin-panel max-w-xl space-y-4" aria-label={title}>
    <AdminLoad resource={resource} />
    {data?.productionReviewed && <dl className="grid gap-2">
      <div><dt className="inline font-semibold">Automatic farmer SMS: </dt>
        <dd className="inline"><AdminBadge tone={data.configured ? 'good' : 'warning'}>{data.configured ? 'Enabled' : 'Provider not configured'}</AdminBadge></dd></div>
      <div><dt className="inline font-semibold">Farmer water SMS review: </dt><dd className="inline">Approved</dd></div>
      <div><dt className="inline font-semibold">Recipients: </dt><dd className="inline">Assigned farmer only</dd></div>
    </dl>}
    {data && !data.productionReviewed && <>
      <dl className="grid gap-2">
        <div><dt className="inline font-semibold">Demo mode: </dt><dd className="inline">{data.active ? 'Armed' : !data.enabled ? 'Off' : 'Not armed'}</dd></div>
        <div><dt className="inline font-semibold">Farmer water SMS review: </dt><dd className="inline">Pending review</dd></div>
        <div><dt className="inline font-semibold">Approved phone: </dt><dd className="inline">{data.recipientEnding ? `Ending in ${data.recipientEnding}` : 'Not configured'}</dd></div>
        {data.scope && <>
          <div><dt className="inline font-semibold">Scope: </dt><dd className="inline">Device #{data.scope.deviceId} · Fishpen #{data.scope.fishpenId}</dd></div>
          <div><dt className="inline font-semibold">Window: </dt><dd className="inline">{adminTime(new Date(data.scope.startsAt).toISOString())} to {adminTime(new Date(data.scope.endsAt).toISOString())}</dd></div>
        </>}
        <div><dt className="inline font-semibold">iProgSMS balance: </dt><dd className="inline">{balance === null ? 'Not verified' : `${balance.toLocaleString('en-PH')} credits`}</dd></div>
      </dl>
      {!data.storageReady && <p role="status" className="admin-notice" data-tone="warning">Demo storage is not ready.</p>}
      {!data.shared && <p role="status" className="admin-notice" data-tone="warning">Shared ESP32 uploads are disabled.</p>}
      {data.assignmentMatches === false && <p role="status" className="admin-notice" data-tone="warning">The configured ESP32 is not assigned to this fishpen.</p>}
      {data.windowStatus === 'upcoming' && <p role="status" className="admin-notice">The test window has not started.</p>}
      {data.windowStatus === 'expired' && <p role="status" className="admin-notice">The test window has ended.</p>}
      <button type="button" className="soft-button" disabled={checking || !data.configured} onClick={() => void checkCredits()}>Check iProg credits</button>
      {error && <p role="alert" className="admin-notice" data-tone="warning">{error}</p>}
      <div role="status">
        <h2>Latest demo notification</h2>
        {data.latest ? <><p>{data.latest.kind} · {data.latest.parameters} · {data.latest.status}</p>
          {data.latest.result && <p className="admin-muted">{data.latest.result}</p>}</> : <p className="admin-muted">
          {data.active ? 'Waiting for two fresh Critical pH or dissolved oxygen readings in a row.' : 'No notification in this window.'}
        </p>}
      </div>
    </>}
    </section>
  </>;
}

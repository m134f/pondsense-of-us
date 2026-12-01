import { useState } from 'react';
import { Gauge, LayoutDashboard, LogOut, Users } from 'lucide-react';
import { apiJson } from '../lib/api';
import { farmerBrand } from '../lib/farmerBrand';
import { AdminHeading, AdminLoad, AdminRefresh, useAdminResource } from './AdminControls';
import { AdminDeviceSettings } from './AdminDeviceSecurity';
import { AdminSmsDemo } from './AdminSmsDemo';
import { AdminUsers } from './AdminPeople';
import { MonitoringDevice, type HardwareInventory } from './SharedHardware';
import { AdminFishRanges } from './AdminPreferences';
import { AdminWaterQuality } from './AdminWaterQuality';
import type { FarmerWaterReport } from '../lib/farmerWaterQuality';
import type { HistoryRange } from '../lib/historyDates';
import './admin.css';

const menu = [
  { path: '/admin/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/admin/users', label: 'Users', Icon: Users },
  { path: '/admin/thresholds', label: 'Fish Ranges', Icon: Gauge }
] as const;

const passkeysPath = '/admin/passkeys';
const smsDemoPath = '/admin/sms-demo';

export type AdminSection = typeof menu[number]['path'] | typeof passkeysPath | typeof smsDemoPath;
export function isAdminSection(path: string): path is AdminSection {
  return path === passkeysPath || path === smsDemoPath || menu.some(item => item.path === path);
}
export type AdminAccount = {
  id: number;
  fullName: string;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  role: 'admin' | 'farmer';
  accountStatus?: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED';
  createdAt?: string;
  fishpenName?: string | null;
  deviceId?: number | null;
};

export function AdminWorkspace({ path, navigate }: { path: AdminSection; navigate: (path: string) => void }) {
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const logout = async () => {
    setSigningOut(true); setError('');
    const response = await apiJson('/api/admin/logout', { method: 'POST', body: '{}' });
    if (!response.error || response.status === 401 || response.status === 403) navigate('/admin/login');
    else setError(response.error);
    setSigningOut(false);
  };
  return <div className="admin-shell">
    <aside className="admin-sidebar">
      <a href="/admin/dashboard" className="admin-brand"><img alt="" src={farmerBrand.logo} width="30" height="30" /><span>{farmerBrand.name}</span></a>
      <nav aria-label="Admin navigation">
        {menu.map(({ path: href, label, Icon }) => <a key={href} href={href} aria-current={path === href ? 'page' : undefined} onClick={e => {
          if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          if (href !== path) navigate(href);
        }}><Icon size={18} aria-hidden="true" /> <span>{label}</span></a>)}
      </nav>
      <footer className="admin-sidebar-footer">
        <button type="button" className="admin-logout" disabled={signingOut} onClick={() => void logout()}><LogOut size={17} aria-hidden="true" /> {signingOut ? 'Logging out...' : 'Logout'}</button>
      </footer>
    </aside>
    <header className="admin-topbar">
      <span className="admin-top-title">Admin Console</span>
    </header>
    <main className="admin-main">
      {error && <p className="admin-notice" data-tone="warning" role="alert">{error}</p>}
      {path === '/admin/dashboard' && <AdminOverview />}
      {path === '/admin/users' && <AdminUsers />}
      {path === '/admin/thresholds' && <AdminFishRanges />}
      {path === smsDemoPath && <><AdminHeading title="Automatic SMS Demo" /><AdminSmsDemo /></>}
      {path === passkeysPath && <>
        <AdminHeading title="Passkeys" />
        <div className="admin-panel"><AdminDeviceSettings onTerminated={() => navigate('/admin/login')} /></div>
      </>}
    </main>
  </div>;
}

type Overview = {
  counts: { farmers: number };
};

function AdminOverview() {
  const overview = useAdminResource<Overview>('/api/admin/overview', 30_000);
  const inventory = useAdminResource<HardwareInventory>('/api/admin/hardware', 15_000);
  const [range, setRange] = useState<HistoryRange | null>(null);
  const reportUrl = range ? `/api/admin/farmer-water-quality?${new URLSearchParams(range)}` : '/api/admin/farmer-water-quality';
  const waterQuality = useAdminResource<FarmerWaterReport>(reportUrl, 0, true);
  const data = overview.error ? null : overview.data;
  const farmers = data?.counts.farmers;
  return <>
    <AdminHeading title="Dashboard" caption={farmers === undefined ? undefined : `${farmers.toLocaleString('en-PH')} total ${farmers === 1 ? 'farmer' : 'farmers'}`}>
      <AdminRefresh busy={overview.busy || inventory.busy || waterQuality.busy} refresh={() => { void overview.refresh(); void inventory.refresh(); void waterQuality.refresh(); }} />
    </AdminHeading>
    <AdminLoad resource={{ ...overview, data }} />
    <MonitoringDevice resource={inventory} />
    <AdminWaterQuality resource={waterQuality} range={range} onRangeChange={setRange} />
  </>;
}

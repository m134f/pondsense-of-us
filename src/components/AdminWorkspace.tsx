import { useState } from 'react';
import { Gauge, LayoutDashboard, LogOut, UserPlus, Users } from 'lucide-react';
import { apiJson } from '../lib/api';
import { farmerBrand } from '../lib/farmerBrand';
import { AdminHeading, AdminLoad, AdminRefresh, useAdminResource } from './AdminControls';
import { AdminDeviceSettings } from './AdminDeviceSecurity';
import { AdminUsers } from './AdminPeople';
import { MonitoringDevice, type HardwareInventory } from './SharedHardware';
import { AdminThresholds } from './AdminPreferences';
import { AdminWaterQuality } from './AdminWaterQuality';
import type { FarmerWaterReport } from '../lib/farmerWaterQuality';
import './admin.css';

const menu = [
  { path: '/admin/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/admin/users', label: 'Users', Icon: Users },
  { path: '/admin/thresholds', label: 'Thresholds', Icon: Gauge }
] as const;

const passkeysPath = '/admin/passkeys';

export type AdminSection = typeof menu[number]['path'] | typeof passkeysPath;
export function isAdminSection(path: string): path is AdminSection {
  return path === passkeysPath || menu.some(item => item.path === path);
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
  const [createFarmer, setCreateFarmer] = useState(false);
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
          if (href !== path) { setCreateFarmer(false); navigate(href); }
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
      {path === '/admin/dashboard' && <AdminOverview navigate={navigate} onCreate={() => { setCreateFarmer(true); navigate('/admin/users'); }} />}
      {path === '/admin/users' && <AdminUsers openCreate={createFarmer} />}
      {path === '/admin/thresholds' && <AdminThresholds />}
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

function AdminOverview({ navigate, onCreate }: { navigate: (path: string) => void; onCreate: () => void }) {
  const overview = useAdminResource<Overview>('/api/admin/overview', 30_000);
  const inventory = useAdminResource<HardwareInventory>('/api/admin/hardware', 15_000);
  const waterQuality = useAdminResource<FarmerWaterReport>('/api/admin/farmer-water-quality');
  const data = overview.error ? null : overview.data;
  const farmers = data?.counts.farmers;
  return <>
    <AdminHeading title="Dashboard"><AdminRefresh busy={overview.busy || inventory.busy || waterQuality.busy} refresh={() => { void overview.refresh(); void inventory.refresh(); void waterQuality.refresh(); }} /></AdminHeading>
    <AdminLoad resource={{ ...overview, data }} />
    <div className="admin-dashboard-tools">
      <MonitoringDevice resource={inventory} />
      <div>
        <dl className="admin-panel admin-metric">
          <dt><Users size={17} aria-hidden="true" /> Total Farmers</dt>
          <dd className={farmers === undefined ? 'admin-metric-label' : undefined}>{farmers?.toLocaleString('en-PH') ?? 'Unavailable'}</dd>
        </dl>
        <section className="admin-quick" aria-labelledby="admin-quick-title">
          <h2 id="admin-quick-title">Quick actions</h2>
          <div className="admin-actions">
            <button type="button" className="primary-button" onClick={onCreate}><UserPlus size={17} aria-hidden="true" /> Create farmer account</button>
            <button type="button" className="soft-button" onClick={() => navigate('/admin/thresholds')}><Gauge size={17} aria-hidden="true" /> Configure thresholds</button>
          </div>
        </section>
      </div>
    </div>
    <AdminWaterQuality resource={waterQuality} />
  </>;
}

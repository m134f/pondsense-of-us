import { useState } from 'react';
import { apiJson } from '../lib/api';
import { showErrorToast, showSuccessToast, showWarningToast } from '../lib/actionAlerts';
import { farmerBrand } from '../lib/farmerBrand';
import { LoginFrame } from './LoginFrame';
import type { AppUser } from '../lib/storage';

export type OwnerSession = { user: { id: number; fullName: string; phone: string; role: 'farmer' | 'admin'; createdAt?: string; mustChangePassword: boolean }; fishpenAssignment: { id: number; name: string; deviceId: number | null } | null };
export function sessionOwner(session: OwnerSession): AppUser {
  return { id: String(session.user.id), fullName: session.user.fullName, phone: session.user.phone, role: session.user.role, createdAt: session.user.createdAt || '', mustChangePassword: session.user.mustChangePassword, fishpenAssignment: session.fishpenAssignment };
}

export function OwnerLogin({ onLogin }: { onLogin: (user: AppUser) => void; navigate: (path: string) => void }) {
  const [phone, setPhone] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <LoginFrame title={farmerBrand.name} subtitle="Fishpen Monitoring">
    <div className="login-intro"><h2>Login</h2><p>Sign in to your fishpen dashboard.</p></div>
    <form className="login-form" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError('');
      const clean = phone.trim().replace(/\s/g, '').replace(/^09/, '+639').replace(/^639/, '+639');
      const result = await apiJson('/api/login', { method: 'POST', body: JSON.stringify({ phone: clean, password }) });
      if (result.error) { setBusy(false); setError(result.error); return; }
      const verified = await apiJson<OwnerSession>('/api/session');
      setBusy(false); setPassword('');
      if (!verified.data || verified.data.user.role !== 'farmer') { setError('Unable to verify your owner session. Please try again.'); return; }
      const owner = sessionOwner(verified.data);
      onLogin(owner);
      if (owner.fishpenAssignment && !owner.mustChangePassword) void showSuccessToast('Login successful.');
    }}>
      <label>Mobile number<input required type="tel" autoComplete="username" value={phone} onChange={e => setPhone(e.target.value)} placeholder="09XXXXXXXXX"/></label>
      <label>Password<input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)}/></label>
      {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm leading-relaxed text-red-700">{error}</p>}
      <button className="primary-button" disabled={busy}>{busy ? 'Signing in…' : 'Login'}</button>
    </form>
    <p className="login-help">Need access or forgot your password? Contact your fishpen administrator.</p>
  </LoginFrame>;
}

export function OwnerPasswordForm({ onDone, lang = 'en', temporary = false }: { onDone?: () => void; lang?: 'en' | 'tl'; temporary?: boolean }) {
  const tl = lang === 'tl';
  const [current, setCurrent] = useState(''); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const fields = [
    { value: current, set: setCurrent, label: temporary ? (tl ? 'Pansamantalang password' : 'Current temporary password') : (tl ? 'Kasalukuyang password' : 'Current password'), auto: 'current-password' },
    { value: password, set: setPassword, label: tl ? 'Bagong password' : 'New password', auto: 'new-password' },
    { value: confirm, set: setConfirm, label: tl ? 'Ulitin ang bagong password' : 'Confirm new password', auto: 'new-password' },
  ];
  return <form className="mt-3 space-y-4" onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    if (password !== confirm) {
      const text = tl ? 'Hindi magkatugma ang password.' : 'Passwords do not match.';
      setError(text);
      void showWarningToast(text);
      return;
    }
    setBusy(true); setError('');
    const result = await apiJson<{ changed: boolean }>('/api/owner/password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: password }) });
    setBusy(false);
    if (!result.data?.changed) {
      const text = tl ? 'Hindi nakumpirma ang pagpapalit ng password.' : 'Password change not confirmed.';
      setError(result.error || text);
      void showErrorToast(text);
    }
    else {
      setCurrent(''); setPassword(''); setConfirm('');
      if (!temporary) void showSuccessToast(tl ? 'Napalitan na ang password.' : 'Password changed.');
      onDone?.();
    }
  }}>
    <p className="text-sm text-slate-600">{tl ? 'Gumamit ng hindi bababa sa 12 character.' : 'Use at least 12 characters.'}</p>
    {fields.map(({ value, set, label, auto }) => <label key={label} className="block text-sm font-semibold">{label}<input required disabled={busy} type="password" minLength={auto === 'new-password' ? 12 : undefined} autoComplete={auto} className="mt-2 w-full rounded-md border border-slate-300 p-3 text-base" value={value} onChange={e => set(e.target.value)} /></label>)}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className="primary-button" disabled={busy}>{busy ? (tl ? 'Sine-save...' : 'Saving...') : (tl ? 'I-save ang bagong password' : 'Save new password')}</button>
  </form>;
}

export function OwnerPasswordChange({ onDone, onLogout, lang = 'en' }: { onDone: () => void; onLogout: () => void; lang?: 'en' | 'tl' }) {
  return <main className="mx-auto max-w-lg px-4 py-10"><h1 className="text-xl font-bold">{lang === 'tl' ? 'Palitan ang pansamantalang password' : 'Change your temporary password'}</h1><OwnerPasswordForm onDone={onDone} lang={lang} temporary /><button type="button" className="soft-button mt-3" onClick={onLogout}>{lang === 'tl' ? 'Mag-logout' : 'Logout'}</button></main>;
}

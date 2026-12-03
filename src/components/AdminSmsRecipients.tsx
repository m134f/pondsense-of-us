import { useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { apiJson } from '../lib/api';
import { confirmAction, showErrorToast, showSuccessToast } from '../lib/actionAlerts';
import { AdminLoad, useAdminResource } from './AdminControls';

type Contact = { id: number; name: string; loginPhone: string | null; ownerAlertPhone: string | null; ownerPhone: string | null };
const normalize = (phone: string) => phone.trim().replace(/[\s()-]/g, '').replace(/^0(?=9)/, '+63').replace(/^63/, '+63');
const masked = (phone: string | null) => phone ? `ending in ${phone.slice(-4)}` : 'not set';

function RecipientsForm({ saved, url }: { saved: Contact; url: string }) {
  const [contact, setContact] = useState(saved);
  const [ownerPhone, setOwnerPhone] = useState(saved.ownerAlertPhone ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const ownerOverride = normalize(ownerPhone);
  const ownerChanged = ownerOverride !== normalize(contact.ownerAlertPhone ?? '');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ownerChanged) return;
    const summary = `Owner: ${masked(contact.ownerPhone)} to ${masked(ownerOverride || contact.loginPhone)}${ownerOverride ? '' : ' (login number)'}.\nSaving does not send an SMS.`;
    const source = (event.nativeEvent as SubmitEvent).submitter ?? event.currentTarget;
    setBusy(true);
    try {
      if (!await confirmAction({ source, title: `Save SMS recipients for ${contact.name}?`, text: summary, label: 'Save recipients' })) return;
      setNotice(null);
      const { data, error } = await apiJson<{ fishpen: Contact }>(url, { method: 'PUT',
        body: JSON.stringify({ fishpenId: contact.id, ownerAlertPhone: ownerPhone.trim() || null }) });
      if (!data?.fishpen) {
        setNotice({ text: error || 'Unable to save SMS recipients.', error: true });
        void showErrorToast('SMS recipient save not confirmed.');
        return;
      }
      setContact(data.fishpen); setOwnerPhone(data.fishpen.ownerAlertPhone ?? '');
      void showSuccessToast('SMS recipients saved. No message was sent.');
    } finally { setBusy(false); }
  }

  return <form onSubmit={save} className="mt-3 space-y-3">
    <dl className="admin-definition">
      <div><dt>Fishpen</dt><dd>{contact.name}</dd></div>
      <div><dt>Farmer login number</dt><dd>{contact.loginPhone || 'Not set'}</dd></div>
      <div><dt>Current owner SMS recipient</dt><dd>{contact.ownerPhone || 'Not set'}</dd></div>
    </dl>
    <fieldset disabled={busy} className="space-y-3">
      <label className="block text-sm font-semibold">Owner SMS number (optional)
        <input type="tel" autoComplete="off" inputMode="tel" placeholder="Uses login number if blank" maxLength={25} className="mt-1 block w-full" value={ownerPhone} onChange={e => { setOwnerPhone(e.target.value); setNotice(null); }} />
      </label>
      <button type="submit" className="primary-button" disabled={busy || !ownerChanged}><Save size={16} aria-hidden="true" />{busy ? 'Saving...' : 'Save SMS recipients'}</button>
    </fieldset>
    {notice && <p role={notice.error ? 'alert' : 'status'} className="admin-notice" data-tone={notice.error ? 'warning' : 'good'}>{notice.text}</p>}
  </form>;
}

function Recipients({ ownerId }: { ownerId: number }) {
  const url = `/api/admin/owners/${ownerId}/sms-recipients`;
  const resource = useAdminResource<{ fishpen: Contact | null }>(url);
  return <>
    <AdminLoad resource={resource} />
    {resource.data && !resource.error && (resource.data.fishpen ? <RecipientsForm saved={resource.data.fishpen} url={url} />
      : <p className="admin-muted">No fishpen is assigned to this farmer.</p>)}
  </>;
}

export function AdminSmsRecipients({ ownerId }: { ownerId: number }) {
  const [open, setOpen] = useState(false);
  return <details className="admin-detail-section" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>SMS recipients</summary>
    {open && <Recipients key={ownerId} ownerId={ownerId} />}
  </details>;
}

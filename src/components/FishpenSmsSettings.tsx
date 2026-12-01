import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { apiJson } from '../lib/api';

type Pen = { id: number; name: string; owner_enabled: boolean; caretaker_phone: string | null; caretaker_enabled: boolean };
type Settings = { fishpens: Pen[]; ownerPhone: string | null; configured: boolean; policy: { reviewed: boolean } };
export const manualSmsPenKey = (owner: string | number) => `pondsense:manual-sms-fishpen:${owner}`;
const maskedPhone = (phone: string) => `**** ${phone.slice(-4)}`;

export function FishpenSmsSettings({ ownerId, lang }: { ownerId: string | number; lang: string }) {
  const tl = lang === 'tl';
  const t = (en: string, fil: string) => tl ? fil : en;
  const [result, setResult] = useState<{ ownerId: string | number; data: Settings | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiJson<Settings>('/api/fishpen-sms').then(({ data }) => {
      if (!cancelled) setResult({ ownerId, data });
    });
    return () => { cancelled = true; };
  }, [ownerId]);
  const current = result?.ownerId === ownerId ? result : null;
  const settings = current?.data;
  const data = Array.isArray(settings?.fishpens) && typeof settings?.policy?.reviewed === 'boolean' ? settings : null;
  const pen = data?.fishpens[0];
  const status = (phone: string | null, enabled: boolean) => phone
    ? `${maskedPhone(phone)} (${enabled ? t('Enabled', 'Naka-on') : t('Off', 'Naka-off')})`
    : t('Not set', 'Walang nakalagay');

  const ready = data?.configured && data.policy.reviewed;
  const automaticStatus = !data?.policy.reviewed ? t('Pending review', 'Hinihintay ang pagsusuri')
    : data.configured ? t('Available', 'Available') : t('Unavailable', 'Hindi available');

  return <section className="card p-4 sm:p-5" aria-labelledby="farmer-sms-heading">
    <h2 id="farmer-sms-heading" className="flex items-center gap-2 text-lg font-bold text-slate-900"><Bell size={20} className="text-teal-700" aria-hidden="true" />{t('SMS Notifications', 'Mga Abiso sa SMS')}</h2>
    <div className="mt-3 space-y-3 text-sm text-slate-600">
      {!current && <p role="status">{t('Loading SMS settings...', 'Kinukuha ang mga setting ng SMS...')}</p>}
      {current && !data && <p role="alert" className="text-red-700">{t('SMS settings could not be loaded.', 'Hindi makuha ang mga setting ng SMS.')}</p>}
      {data && <>
        <dl className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2">
          <dt className="font-medium text-slate-800">{t('Automatic water SMS', 'Awtomatikong SMS para sa tubig')}</dt>
          <dd className={`rounded px-2 py-1 text-xs font-bold ${ready ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{automaticStatus}</dd>
        </dl>
        <p>{data.policy.reviewed
          ? t('Only confirmed Critical sensor readings can trigger a text. Manual tests and warnings do not.', 'Kumpirmadong kritikal na sukat ng sensor lang ang puwedeng magpadala ng SMS. Hindi kasama ang manual test at babala.')
          : t('Automatic water alerts are off until the alert rules are reviewed. Enabled recipients are saved but will not receive these alerts yet.',
            'Naka-off muna ang awtomatikong SMS habang sinusuri ang mga tuntunin sa alert. Naka-save ang mga tatanggap pero hindi pa sila makatatanggap ng mga alert na ito.')}</p>
        {pen ? <dl className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
          <div><dt>{t('Fishpen owner', 'May-ari ng fishpen')}</dt><dd className="mt-1 font-semibold text-slate-900">{status(data.ownerPhone, pen.owner_enabled)}</dd></div>
          <div><dt>{t('Caretaker', 'Tagapag-alaga')}</dt><dd className="mt-1 font-semibold text-slate-900">{status(pen.caretaker_phone, pen.caretaker_enabled)}</dd></div>
        </dl> : <p>{t('No fishpen is assigned yet.', 'Wala pang nakatalagang fishpen.')}</p>}
        <p>{t('Contact the administrator to update SMS recipients.', 'Makipag-ugnayan sa admin para baguhin ang mga tatanggap ng SMS.')}</p>
      </>}
    </div>
  </section>;
}

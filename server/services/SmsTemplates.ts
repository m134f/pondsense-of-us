import { farmerBrand } from '../../src/lib/farmerBrand';
import { units, type Parameter } from '../../src/lib/recommendations';

const labels: Record<Parameter, string> = { ph: 'pH', temperature: 'Temp', dissolvedOxygen: 'DO', turbidity: 'Labo' };
const notice = { initial: 'ALERT', reminder: 'REMINDER', update: 'UPDATE' } as const;
export type IncidentNotificationKind = keyof typeof notice;

const stamp = (at: number) => new Date(at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour12: false });
const reading = (key: Parameter, value: number | null | undefined) =>
  `${labels[key]}: ${value}${units[key] ? ` ${units[key]}` : ''}`;

export function criticalWaterSms(kind: IncidentNotificationKind, fishpen: string, keys: Parameter[],
  values: Partial<Record<Parameter, number>>, at: number) {
  const readings = keys.map(key => reading(key, values[key])).join('; ');
  const heading = `${farmerBrand.name} ${notice[kind] ?? notice.initial}`;
  return `${heading}: Kritikal\nFishpen: ${fishpen}\n${readings}\n${stamp(at)} PHT\nSuriin ang isda at tubig. Sukatin ulit.`.slice(0, 480);
}

export function legacyWaterSms(fishpen: string, key: Parameter, value: number | null, at: number, critical: boolean) {
  return `${farmerBrand.name} ALERT: ${critical ? 'Kritikal' : 'Babala'}\nFishpen: ${fishpen}\n${reading(key, value)}\n${stamp(at)} PHT\nSuriin ang isda at tubig. Sukatin ulit.`;
}

export function harvestReminderSms(species: string, fishpen: string | null, daysLeft: number) {
  const timing = daysLeft < 0 ? 'lampas na sa target na petsa' : daysLeft === 0 ? 'ngayon'
    : daysLeft === 1 ? 'bukas' : `sa loob ng ${daysLeft} araw`;
  return `${farmerBrand.name}: Planong anihan ng ${species}${fishpen ? ` sa ${fishpen}` : ''}: ${timing}. Suriin ang isda at tubig bago mag-ani.`;
}

export function accountSms(name: string | null | undefined, action: 'register' | 'login') {
  const greeting = name ? `Kumusta, ${name}!` : 'Kumusta!';
  return action === 'register' ? `${greeting} Handa na ang account mo sa ${farmerBrand.name}.`
    : `${greeting} May nag-login sa account mo sa ${farmerBrand.name}.`;
}

export const smsConnectionTestMessage = `${farmerBrand.name}: Pagsubok lang ito sa SMS. Walang alerto sa tubig.`;

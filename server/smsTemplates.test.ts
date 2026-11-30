import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountSms, criticalWaterSms, harvestReminderSms, legacyWaterSms, smsConnectionTestMessage } from './services/SmsTemplates';

// These fixtures use characters in the basic GSM-7 alphabet, all one septet each.
function assertSingleSegment(message: string) {
  assert.match(message, /^[A-Za-z0-9 .,;:/'!\n-]+$/);
  assert.ok(message.length <= 160, `One segment exceeded: ${message.length}`);
}

const at = Date.parse('2026-11-30T12:49:58Z');
const timestamp = '11/30/2026, 20:49:58 PHT';

test('Critical initial, reminder and update messages have distinct headings, with every confirmed reading in one body', () => {
  for (const [kind, title] of [['initial', 'ALERT'], ['reminder', 'REMINDER'], ['update', 'UPDATE']] as const) {
    const message = criticalWaterSms(kind, 'Cuyab B', ['ph', 'dissolvedOxygen'], { ph: 5.8, dissolvedOxygen: 2.4 }, at);
    assert.equal(message, `Cuyab's Bay Pen ${title}: Kritikal\nFishpen: Cuyab B\npH: 5.8; DO: 2.4 mg/L\n${timestamp}\nSuriin ang isda at tubig. Sukatin ulit.`);
    assertSingleSegment(message);
  }
  const onlyDo = criticalWaterSms('initial', 'Cuyab B', ['dissolvedOxygen'], { ph: 7, dissolvedOxygen: 2.4 }, at);
  assert.match(onlyDo, /\nDO: 2\.4 mg\/L\n/);
  assert.doesNotMatch(onlyDo, /pH:/);
  const onlyPh = criticalWaterSms('initial', 'Cuyab B', ['ph'], { ph: 5.8 }, at);
  assert.match(onlyPh, /\npH: 5\.8\n/);
  assert.doesNotMatch(onlyPh, /DO:/);
});

test('harvest reminders use natural wording for all four scheduled cases', () => {
  for (const [day, timing] of [[7, 'sa loob ng 7 araw'], [1, 'bukas'], [0, 'ngayon'], [-1, 'lampas na sa target na petsa']] as const) {
    const message = harvestReminderSms('Tilapia', 'Cuyab B', day);
    assert.equal(message, `Cuyab's Bay Pen: Planong anihan ng Tilapia sa Cuyab B: ${timing}. Suriin ang isda at tubig bago mag-ani.`);
    assertSingleSegment(message);
  }
  assert.match(harvestReminderSms('Tilapia', null, 1), /ng Tilapia: bukas/);
});

test('legacy water, account and test messages use the same name and fit typical one-segment samples', () => {
  for (const [critical, status] of [[false, 'Babala'], [true, 'Kritikal']] as const) {
    const message = legacyWaterSms('Cuyab B', 'temperature', 34, at, critical);
    assert.equal(message, `Cuyab's Bay Pen ALERT: ${status}\nFishpen: Cuyab B\nTemp: 34 C\n${timestamp}\nSuriin ang isda at tubig. Sukatin ulit.`);
    assertSingleSegment(message);
  }
  assert.equal(accountSms('Juan', 'register'), "Kumusta, Juan! Handa na ang account mo sa Cuyab's Bay Pen.");
  assert.equal(accountSms('Juan', 'login'), "Kumusta, Juan! May nag-login sa account mo sa Cuyab's Bay Pen.");
  assert.equal(smsConnectionTestMessage, "Cuyab's Bay Pen: Pagsubok lang ito sa SMS. Walang alerto sa tubig.");
  [accountSms('Juan', 'register'), accountSms('Juan', 'login'), smsConnectionTestMessage].forEach(assertSingleSegment);
});

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');

const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5180');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date('2026-11-27T16:03:00Z'));
    const reading = (id, recordedAt, day, timestamp, inputMode, ph) => ({
      day, id, recordedAt, timestamp, inputMode, ph,
      temperature: null, dissolvedOxygen: null, turbidity: null, ammonia: null, bestFish: '', score: null
    });
    const today = reading('1', '2026-11-27T16:00:00Z', '2026-11-28', '11/28/2026, 12:00:00 AM', 'manual', 7.2);
    const previous = { ...reading('sensor-1', '2026-11-27T15:59:59Z', '2026-11-27', '11/27/2026, 11:59:59 PM', 'sensor', 9.1), turbidity: 0 };
    const estimate = { ...reading('sensor-2', '2026-11-27T15:59:58Z', '2026-11-27', '11/27/2026, 11:59:58 PM', 'sensor', 7.2), turbidity: 989.55, turbidityEstimated: true };
    const rawOnly = { ...reading('sensor-3', '2026-11-27T15:59:57Z', '2026-11-27', '11/27/2026, 11:59:57 PM', 'sensor', 7.2),
      turbidityVoltage: 1.628, turbidityRaw: 2000, ammonia: 0.5 };
    const full = { ...reading('sensor-4', '2026-11-27T15:59:56Z', '2026-11-27', '11/27/2026, 11:59:56 PM', 'sensor', 7.4),
      temperature: 28, dissolvedOxygen: 6.2, turbidity: 30, bestFish: 'Legacy fish', score: 100 };
    const legacy = reading('2', undefined, '2026-11-18', '11/18/2026, 8:00:00 AM', 'manual', 7.4);
    const old = reading('3', '2026-09-03T04:00:00Z', '2026-09-03', '9/3/2026, 12:00:00 PM', 'manual', 7.3);
    const recent = [today, previous, estimate, rawOnly, full, legacy];
    const requests = [];
    const synced = { ...previous, id: 'sensor-80', timestamp: '11/27/2026, 11:58:00 PM',
      recordedAt: '2026-11-27T15:58:00Z', syncedAt: '2026-11-27T16:04:00Z' };
    let offlineUploaded = false;
    let failFirstOldRequest = true;
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/readings') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        if (url.searchParams.get('source') === 'offline') {
          return route.fulfill({ json: { sessions: offlineUploaded && (!from || from <= synced.day && synced.day <= to) ? [synced] : [] } });
        }
        if (!from) return route.fulfill({ json: { sessions: offlineUploaded ? [...recent, synced] : recent } });
        requests.push([from, to]);
        if (from === old.day && failFirstOldRequest) {
          failFirstOldRequest = false;
          return route.fulfill({ status: 503, json: {} });
        }
        return route.fulfill({ json: { sessions: [...recent, old].filter(row => from <= row.day && row.day <= to) } });
      }
      const responses = {
        '/api/session': { user: { id: 11, fullName: 'History Farmer', role: 'farmer', mustChangePassword: false }, fishpenAssignment: { id: 5, name: 'Fixture Pen', deviceId: null } },
        '/api/sensors/latest': { telemetry: null },
        '/api/sensors/trend': { readings: [] }
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });
    const status = text => page.getByText(text, { exact: true }).waitFor();
    const period = page.getByLabel('Date range (PHT)', { exact: true });
    const exportButton = page.getByRole('button', { name: 'Export CSV' });
    await page.goto(new URL('/history', base).href);
    await status('6 of 6 records shown');
    const row = timestamp => page.getByRole('row').filter({ hasText: timestamp });
    const zero = '0.00 NTU · Safe';
    const voltageEstimate = '60.65 NTU · Warning';
    await page.getByText('Turbidity NTU is a sensor estimate. It is not used for overall status or fish scoring.', { exact: true }).waitFor();
    await row(previous.timestamp).getByText(zero, { exact: true }).waitFor();
    await row(previous.timestamp).getByText('No recommendation', { exact: true }).waitFor();
    await row(estimate.timestamp).getByRole('cell', { name: '\u2014', exact: true }).waitFor();
    await row(rawOnly.timestamp).getByText(voltageEstimate, { exact: true }).waitFor();
    await row(rawOnly.timestamp).getByText('1/1 measured', { exact: true }).waitFor();
    await row(rawOnly.timestamp).getByRole('button', { name: /^View record/ }).click();
    const detail = page.getByRole('dialog', { name: 'Measurement Record' });
    await detail.getByText(voltageEstimate, { exact: true }).waitFor();
    assert.equal(await detail.locator('dt').count(), 4);
    await detail.getByText('Turbidity NTU is a sensor estimate.', { exact: true }).waitFor();
    assert.doesNotMatch(await detail.innerText(), /ammonia|not calibrated|no calibrated|NTU not verified/i);
    await detail.getByRole('button', { name: 'Close' }).click();
    await row(full.timestamp).getByText(/^Preliminary match:/).waitFor();
    await row(full.timestamp).getByText('3/3 measured', { exact: true }).waitFor();
    assert.equal(await row(full.timestamp).getByText('Legacy fish').count(), 0);
    await period.selectOption('today');
    await status('1 of 1 records shown');
    assert.deepEqual(requests.at(-1), ['2026-11-28', '2026-11-28']);
    await period.selectOption('month');
    await status('6 of 6 records shown');
    assert.deepEqual(requests.at(-1), ['2026-10-30', '2026-11-28']);
    await period.selectOption('week');
    await status('5 of 5 records shown');
    assert.deepEqual(requests.at(-1), ['2026-11-22', '2026-11-28']);
    await page.getByLabel('Filter by source').selectOption('sensor');
    await page.getByLabel('Filter by status').selectOption('critical');
    await status('1 of 5 records shown');
    const download = page.waitForEvent('download');
    await exportButton.click();
    const csv = await fs.readFile(await (await download).path(), 'utf8');
    assert.ok(csv.includes(previous.timestamp));
    assert.match(csv, /"Turbidity output"/);
    assert.match(csv, /"","[^\r\n]*"0\.00 NTU · Safe · Sensor estimate"/);
    assert.ok(!csv.includes(today.timestamp) && !csv.includes(legacy.timestamp));

    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByLabel('Filter by source').selectOption('all');
    await page.getByLabel('Filter by status').selectOption('all');
    await period.selectOption('custom');
    await page.getByLabel('From (PHT)', { exact: true }).fill('2026-09-04');
    await page.getByLabel('To (PHT)', { exact: true }).fill('2026-09-03');
    await status('The start date must be on or before the end date.');
    assert.equal(await exportButton.isDisabled(), true);
    assert.equal(requests.length, 3);
    await page.getByLabel('From (PHT)', { exact: true }).fill('2026-09-03');
    await status('Could not load records for the selected dates.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await status('1 of 1 records shown');
    await page.getByRole('heading', { name: old.timestamp, exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await period.selectOption('all');
    await status('6 of 6 records shown');
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: previous.timestamp, exact: true }) });
    await card.getByText(zero, { exact: true }).waitFor();
    await card.getByRole('button', { name: 'View record' }).click();
    await detail.getByText(zero, { exact: true }).waitFor();
    await detail.getByRole('button', { name: 'Close' }).click();
    const allDownload = page.waitForEvent('download');
    await exportButton.click();
    const allCsv = await fs.readFile(await (await allDownload).path(), 'utf8');
    const csvRow = allCsv.split('\n').find(line => line.includes(rawOnly.timestamp));
    assert.match(csvRow, /"","","","[^\r\n]*,"60\.65 NTU · Warning · Sensor estimate"$/);
    assert.doesNotMatch(allCsv, /ammonia|no calibrated|NTU not verified|989\.55|Legacy fish/i);
    await page.getByLabel('Filter by source').selectOption('offline');
    await status('No offline-synced readings in this date range.');
    offlineUploaded = true;
    await page.getByText('1 of 1 records shown', { exact: true }).waitFor({ timeout: 15000 });
    const offlineCard = page.getByRole('article').filter({ hasText: 'Offline - Synced' });
    await offlineCard.getByRole('heading', { name: synced.timestamp, exact: true }).waitFor();
    await offlineCard.getByRole('button', { name: 'View record' }).click();
    await detail.getByText(/Synced at: .*\(PHT\)/).waitFor();
    await detail.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Refresh history' }).click();
    await offlineCard.waitFor();
    await period.selectOption('today');
    await status('No offline-synced readings in this date range.');
    await period.selectOption('week');
    await offlineCard.waitFor();
    await period.selectOption('all');
    await page.getByLabel('Filter by source').selectOption('all');
    await status('7 of 7 records shown');
    await offlineCard.waitFor();
    console.log('Offline-only history, separate time labels, and in-place refresh passed.');
    console.log('History date presets, old custom dates, failed-range retry, Philippine midnight, combined filters, filtered CSV, and mobile layout passed.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

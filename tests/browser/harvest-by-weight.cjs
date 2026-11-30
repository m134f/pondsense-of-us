const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');
const createHarvest = require('./harvest-fixture.cjs');

async function main() {
  const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5191');
  assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 860 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    const fishpenAssignment = { id: 7, name: 'Cuyab', deviceId: null };
    const legacy = { id: 45, species: 'Mamali', fishpenName: 'Cuyab', stockingDate: '2025-11-01', stockedCount: 100,
      targetHarvestDate: '2025-12-01', actualHarvestDate: '2025-12-01', harvestedKg: 22.5, sellingPrice: 100, targetWeightG: null,
      samples: [], harvestEvents: [], mortalities: [{ id: 1, mortalityDate: '2025-11-20', deadCount: 3 }] };
    const fixture = createHarvest(fishpenAssignment, [legacy]);
    const writes = [];
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname, method = req.method();
      if (method !== 'GET') writes.push({ path, body: req.postDataJSON() });
      const data = fixture(method, path, req.postDataJSON() ?? undefined);
      if (data) return route.fulfill(data);
      const responses = {
        '/api/session': { user: { id: 1, role: 'farmer', fullName: 'Farmer', mustChangePassword: false }, fishpenAssignment },
        '/api/sensors/devices': { devices: [] }, '/api/readings': { sessions: [] }, '/api/sensors/latest': { telemetry: null }
      };
      return route.fulfill({ json: responses[path] ?? {} });
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const heading = name => page.getByRole('heading', { name, exact: true });
    const confirm = (title, name) => page.getByRole('dialog', { name: title, exact: true }).getByRole('button', { name, exact: true }).click();
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(new URL('/harvest', base).href);
    await button('Add Fish Group').click();
    await page.getByRole('radio', { name: 'By Weight (kg)' }).check();
    assert.equal(await page.getByLabel('Number of fish stocked').count(), 0);
    const weight = page.getByLabel('Total weight of fish stocked (kg)');
    await weight.fill('50.125');
    await page.getByLabel('Date fish were stocked').fill('2025-12-01');
    await page.getByLabel('Your planned harvest date').fill('2026-01-01');
    await page.getByText('Optional details', { exact: true }).click();
    await page.getByLabel('Send harvest SMS reminders when available').check();
    await fits();
    await button('Save Fish Group').click();
    await confirm('Are you sure you want to save this record?', 'Save fish group');
    await heading('Harvest Management').waitFor();
    assert.deepEqual([writes[0].body.stockingMethod, writes[0].body.stockedCount, writes[0].body.stockedWeightKg, writes[0].body.reminderSms],
      ['weight', null, 50.125, true]);

    await button('Record Harvest').click();
    await page.getByLabel('Which fish group?').selectOption('46');
    assert.equal(await page.getByRole('group', { name: 'Stock balance' }).count(), 0);
    assert.equal(await page.getByLabel('Number of fish harvested (optional)', { exact: true }).getAttribute('required'), null);
    await page.getByLabel('Harvested weight (kg)').fill('70.25');
    await page.getByText('Optional details', { exact: true }).click();
    await page.getByLabel('Selling price per kg').fill('120');
    await button('Save Record').click();
    await confirm('Save this partial harvest?', 'Save harvest');
    await heading('Harvest Record Saved!').waitFor();
    assert.equal(writes.at(-1).body.fishCount, null);
    assert.equal(writes.at(-1).body.weightKg, '70.25');
    await page.getByText('Balance unavailable', { exact: true }).waitFor();
    await button('View Harvest Records').click();
    await page.getByRole('button', { name: /#46/ }).click();
    await page.getByText('Survival rate:', { exact: false }).getByText('N/A', { exact: true }).waitFor();
    assert.equal(await page.getByText(/^Remaining:/).count(), 0);

    await button('Record Fish Deaths').click();
    await page.getByLabel('Weight of dead fish (kg)').fill('1.275');
    await button('Save Record').click();
    await confirm('Save this fish death record?', 'Save fish deaths');
    await page.locator('.swal2-toast').getByText('Fish death record saved.', { exact: true }).waitFor();
    assert.deepEqual([writes.at(-1).body.deadCount, writes.at(-1).body.deadWeightKg], [null, 1.275]);
    await button('Back to Fish Group').click();
    await page.getByText('1.275 kg', { exact: true }).filter({ visible: true }).first().waitFor();
    await button('Edit fish group').click();
    assert.equal(await page.getByRole('radio', { name: 'By Weight (kg)' }).isDisabled(), true);
    assert.equal(await weight.inputValue(), '50.125');
    await button('Back to Fish Group').click();
    await button('Back to Records').click();
    const download = page.waitForEvent('download');
    await button('Export CSV').click();
    const report = await fs.readFile(await (await download).path(), 'utf8');
    assert.match(report, /"","70\.25","120","8430","weight","50\.125"/);
    assert.match(report, /"100","2025-12-01","2025-12-01","complete","","22\.5","100","2250","quantity",""/);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: /#45/ }).click();
    await page.getByRole('table').getByText('3 fish', { exact: true }).waitFor();
    await page.getByRole('table').getByText('22.5 kg', { exact: true }).waitFor();
    await fits();
    console.log('Weight stocking, grow-out harvest, mortality, sales export, and old quantity group passed.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

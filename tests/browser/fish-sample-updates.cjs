const assert = require('node:assert/strict');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');
const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5188');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(6_000);
    const start = Date.parse('2026-12-01T10:00:00Z');
    const now = start + 10_000;
    await page.clock.install({ time: new Date(start) });
    await page.clock.pauseAt(new Date(now));
    let uploadsRead = 0;
    const writes = [];
    const sample = (id, at, fields = {}) => {
      const time = new Date(at).toISOString();
      return { id, deviceId: 14, assignmentId: 'test-assignment', deviceName: 'Test ESP32',
        recordedAt: time, sampledAt: time, receivedAt: time, ph: 7.25, temperatureC: 28.1,
        dissolvedOxygen: 6.1, turbidityNtu: 62.40, ...fields };
    };
    let latest = sample(40, now - 2_000);
    await page.route('**/api/**', async route => {
      const request = route.request();
      if (request.method() !== 'GET') {
        writes.push(request.method());
        return route.abort();
      }
      const path = new URL(request.url()).pathname;
      if (path === '/api/sensors/latest') uploadsRead++;
      return route.fulfill({ json: {
        '/api/session': { user: { id: 499, fullName: 'Test Owner', role: 'farmer' },
          fishpenAssignment: { id: 42, name: 'Test Fishpen', deviceId: 14 } },
        '/api/sensors/latest': { telemetry: latest, hardwareAssigned: true },
        '/api/readings': { sessions: [] },
        '/api/fish-species': { profiles: [] }
      }[path] ?? {} });
    });
    const see = (label, root = page) => root.getByText(label, { exact: typeof label === 'string' }).waitFor();
    const publish = async next => {
      latest = next;
      const polled = page.waitForResponse(r => r.url().endsWith('/api/sensors/latest'));
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await polled;
    };
    await page.goto(new URL('/fish-suitability', base).href);
    const water = page.getByRole('region', { name: 'Water Quality Analysis' });
    const result = page.getByRole('region', { name: 'Fish Match', exact: true });
    const analyze = water.getByRole('button', { name: 'Analyze', exact: true });
    const again = water.getByRole('button', { name: 'Analyze Again', exact: true });
    const notice = water.getByText('New sample available', { exact: true });
    const score = result.getByRole('progressbar', { name: 'Match' });
    const time = () => water.locator('time').getAttribute('datetime');
    await see('7.25', water);
    assert.equal(uploadsRead, 1);
    assert.equal(await score.count(), 0);
    await analyze.and(page.locator(':enabled')).press('Enter');
    await see(/^Analyzed sample:/, water);
    await see('Tied for Best Match', result);
    const analyzedAt = await time();
    assert.equal(analyzedAt, latest.sampledAt);
    assert.equal(await score.getAttribute('aria-valuenow'), '100');

    latest = sample(41, now + 4_000, { ph: 6.8, dissolvedOxygen: 4.5 });
    await page.clock.runFor(4_999);
    assert.equal(uploadsRead, 1);
    await page.clock.runFor(1);
    await notice.waitFor();
    assert.equal(uploadsRead, 2);
    assert.equal(await time(), analyzedAt);
    await see('7.25', water);
    assert.equal(await score.getAttribute('aria-valuenow'), '100');

    await again.press('Enter');
    await see('6.80', water);
    await see('Tilapia', result);
    assert.equal(await time(), latest.sampledAt);
    assert.equal(await score.getAttribute('aria-valuenow'), '67');
    assert.equal(await notice.count(), 0);
    const refreshedAt = await time();

    await publish(sample(42, now + 5_000, { ph: null, temperatureC: null, dissolvedOxygen: null }));
    await see('No valid readings or species ranges.', water);
    assert.ok(await again.isDisabled());
    assert.equal(await notice.count(), 0);
    assert.equal(await time(), refreshedAt);
    assert.equal(await score.getAttribute('aria-valuenow'), '67');

    await publish(sample(43, now + 1_000));
    await again.and(page.locator(':enabled')).waitFor();
    assert.equal(await notice.count(), 0);
    assert.equal(await time(), refreshedAt);

    await publish(sample(44, now + 5_000, { dissolvedOxygen: 2.4 }));
    await see('Confirmed critical: Dissolved Oxygen', result);
    await see('2.40 mg/L', water);
    assert.equal(await score.count(), 0);
    assert.equal(await result.getByRole('heading', { name: 'Preliminary Assessment' }).count(), 0);
    await again.press('Enter');
    await see('Matching is skipped when a measured parameter is Critical.', result);
    assert.equal(await score.count(), 0);

    await publish(sample(45, now + 5_000));
    await see(/^Live sample:/, water);
    assert.equal(await score.count(), 0);
    await again.press('Enter');
    await score.waitFor();
    await page.clock.runFor(2_000);
    await publish(latest);
    for (let i = 0; i < 2; i++) {
      const polled = page.waitForResponse(r => r.url().endsWith('/api/sensors/latest'));
      await page.clock.runFor(5_000);
      await polled;
      await again.and(page.locator(':enabled')).waitFor();
    }
    await page.clock.runFor(2_999);
    await again.and(page.locator(':enabled')).waitFor();
    await page.clock.runFor(1);
    await see('Waiting for fresh sensor readings.', water);
    assert.ok(await again.isDisabled());
    assert.equal(await score.count(), 0);
    assert.equal(await water.locator('time').count(), 0);

    await publish(sample(46, now + 20_000));
    await see(/^Live sample:/, water);
    assert.equal(await score.count(), 0);
    await again.press('Enter');
    await score.waitFor();
    await publish(null);
    await see('Waiting for fresh sensor readings.', water);
    assert.ok(await again.isDisabled());
    assert.equal(await score.count(), 0);
    assert.deepEqual(writes, []);
    console.log('Five-second polling, frozen analyzed values/time/score, valid and older uploads, exact stale expiry, Critical, and offline passed. No API writes.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

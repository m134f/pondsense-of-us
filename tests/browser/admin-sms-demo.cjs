const assert = require('node:assert/strict');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');

async function main() {
  const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5191');
  assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 860 }, serviceWorkers: 'block' });
    const posts = [];
    const now = Date.now();
    let assignmentMatches = true;
    let windowStatus = 'open';
    let productionReviewed = false;
    let configured = true;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST') posts.push(path);
      if (path === '/api/admin/session') return route.fulfill({ json: { admin: { id: 1, role: 'admin' } } });
      if (path === '/api/admin/sms-demo/credits') return route.fulfill({ json: { balance: 2 } });
      if (path === '/api/admin/sms-demo') return route.fulfill({ json: {
        enabled: true, active: !productionReviewed && assignmentMatches && windowStatus === 'open', configured, storageReady: true, shared: true, productionReviewed,
        assignmentMatches, windowStatus,
        recipientEnding: '0001', scope: { deviceId: 7, fishpenId: 5, startsAt: now - 60000, endsAt: now + 60000 },
        latest: { kind: 'initial', parameters: 'ph,dissolvedOxygen', status: 'accepted', result: 'Handset delivery is not confirmed.' }
      } });
      return route.fulfill({ status: 404, json: {} });
    });
    await page.goto(new URL('/admin/sms-demo', base).href);
    await page.getByRole('heading', { name: 'Automatic SMS Demo' }).waitFor();
    await page.getByText('Armed', { exact: true }).waitFor();
    await page.getByText('Pending review', { exact: true }).waitFor();
    await page.getByText('initial · ph,dissolvedOxygen · accepted', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Check iProg credits' }).click();
    await page.getByText('2 credits', { exact: true }).waitFor();
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.getByRole('button', { name: /send (test|sms)/i }).count(), 0);
    }
    assignmentMatches = false;
    await page.reload();
    await page.getByText('Not armed', { exact: true }).waitFor();
    await page.getByText('The configured ESP32 is not assigned to this fishpen.', { exact: true }).waitFor();
    assignmentMatches = true;
    windowStatus = 'expired';
    await page.reload();
    await page.getByText('Not armed', { exact: true }).waitFor();
    await page.getByText('The test window has ended.', { exact: true }).waitFor();
    productionReviewed = true;
    assignmentMatches = false;
    await page.reload();
    const production = page.getByRole('region', { name: 'Automatic Water Quality SMS' });
    await production.getByText('Enabled', { exact: true }).waitFor();
    await production.getByText('Approved', { exact: true }).waitFor();
    await production.getByText('Assigned farmer only', { exact: true }).waitFor();
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await production.getByRole('button').count(), 0);
      assert.equal(await production.getByText(/not armed|test window|configured ESP32|latest demo notification|ending in 0001/i).count(), 0);
    }
    configured = false;
    await page.reload();
    await production.getByText('Provider not configured', { exact: true }).waitFor();
    assert.equal(await production.getByText('Enabled', { exact: true }).count(), 0);
    assert.deepEqual(posts, ['/api/admin/sms-demo/credits']);
    console.log('Production and demo SMS states render on phone and desktop without a manual Send action.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

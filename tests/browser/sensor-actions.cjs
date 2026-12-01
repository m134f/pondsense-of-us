// Run with Vite on port 5175 and PONDSENSE_PLAYWRIGHT pointing to a Playwright installation.
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, serviceWorkers: 'block' });
    const url = (process.env.PONDSENSE_BROWSER_URL || 'http://localhost:5175') + '/dashboard';
    const fishUrl = new URL('/fish-suitability', url).href;
    const output = 'outputs/sensor-actions';
    const pen = { id: 42, name: 'Test Fishpen', deviceId: 14 };
    const writes = [];
    let scenario = 'alerts';
    fs.mkdirSync(output, { recursive: true });
    await page.route('**/api/**', async route => {
      const request = route.request();
      if (request.method() !== 'GET') {
        writes.push(request.url());
        return route.abort();
      }
      const path = new URL(request.url()).pathname;
      if (scenario === 'sensor-error' && path === '/api/sensors/latest') {
        return route.fulfill({ status: 503, json: { message: 'Sensor API unavailable' } });
      }
      const timestamp = new Date(Date.now() - (scenario === 'stale' ? 20_000 : 500)).toISOString();
      const shared = ['unassigned', 'assigned-waiting', 'assigned-live', 'assigned-offline'].includes(scenario);
      const offline = scenario === 'assigned-offline';
      const fishComparison = ['fish-comparison', 'calibrated-safe', 'calibrated-warning'].includes(scenario);
      const latest = ['missing', 'unassigned', 'assigned-waiting'].includes(scenario) ? null : {
        id: scenario === 'fish-refresh' ? 45 : scenario === 'fish-critical' ? 46 : 44, deviceId: 14, deviceName: 'Test ESP32', sampledAt: timestamp, recordedAt: timestamp,
        receivedAt: new Date().toISOString(), rawValue: fishComparison ? 1900 : 2200,
        voltage: ['extrapolated', 'stale'].includes(scenario) ? 1.602 : scenario === 'estimate-critical' ? 0.5 : scenario === 'invalid-turbidity' ? 3.3 : 2.5,
        ph: fishComparison ? 8.28 : scenario === 'fish-refresh' || scenario === 'fish-critical' ? 6.8 : scenario === 'assigned-updated' ? 7.42 : scenario === 'normal' ? 7.2 : 5,
        temperatureC: fishComparison ? 26.1 : scenario.startsWith('fish-') ? 28 : scenario === 'normal' ? 27 : 35,
        // The three-sensor firmware omits DO. A separate fixture exercises guidance for measured DO.
        dissolvedOxygen: scenario === 'alerts' || scenario === 'fish-critical' ? 2.4 : scenario === 'fish-refresh' ? 6.1 : null,
        turbidityNtu: scenario === 'calibrated-safe' ? 50 : scenario === 'calibrated-warning' ? 134 : ['normal', 'fish-comparison', 'extrapolated', 'stale', 'estimate-critical', 'custom-rule', 'invalid-turbidity'].includes(scenario) ? null : 210
      };
      if (latest && offline) {
        latest.sampledAt = latest.recordedAt = latest.receivedAt = new Date(Date.now() - 90_000).toISOString();
      }
      const responses = {
        '/api/session': { user: { id: 499, fullName: 'Test Owner', role: 'farmer', mustChangePassword: false }, fishpenAssignment: pen },
        '/api/sensors/latest': { telemetry: latest, ...(shared ? { hardwareAssigned: scenario !== 'unassigned' } : {}) },
        '/api/sensors/trend': { readings: latest ? [latest] : [] },
        '/api/turbidity-alert-rule': { rule: { warningFrom: scenario === 'custom-rule' ? 20 : 25, criticalAbove: 100, approval: 'pending' } },
        '/api/readings': { sessions: [] },
        '/api/recommendations': { recommendations: [{ parameter: 'ph', value: 4.8, source: 'sensor', recordedAt: '2026-01-01T00:00:00Z', state: 'stale', priority: 'WATCH', range: [6.5, 8.5], rule: 'test-fixture' }], reference: 'Application reference ranges' },
        '/api/recommendations/history': { history: [{ id: 9, fishpenName: pen.name, deviceId: null, recordedAt: timestamp, acknowledgedAt: null, payload: { parameter: 'ph', value: 4.8, source: 'manual', recordedAt: timestamp, state: 'critical', priority: 'URGENT', range: [6.5, 8.5], rule: 'test-fixture', reference: 'Application reference ranges' } }] }
      };
      return route.fulfill({ json: responses[path] ?? {} });
    });
    const section = page.locator('#farmer-recommended-actions');
    const overview = page.getByRole('region', { name: 'Current measurements' });
    const deviceStatus = overview.locator('.dashboard-device-line');
    const assertBlankMetric = async (name) => {
      const card = overview.getByRole('article', { name, exact: true });
      assert.equal((await card.innerText()).trim(), name);
    };
    const assertBlankOverview = async () => {
      for (const name of ['pH', 'Temperature', 'Dissolved Oxygen', 'Turbidity']) await assertBlankMetric(name);
      assert.equal(await overview.locator('.dashboard-condition strong, time').count(), 0);
      assert.doesNotMatch(await deviceStatus.innerText(), /Last reading:/);
    };
    const checkBlank = async () => {
      await section.getByRole('heading', { name: 'Recommendations', exact: true }).waitFor();
      assert.equal((await section.innerText()).replace(/\s+/g, ' ').trim(), 'Recommendations Recommendation history');
    };
    const noOverflow = async () => assert.equal(await section.evaluate(el =>
      document.documentElement.scrollWidth <= innerWidth &&
      Array.from(el.querySelectorAll('article, article dt, article dd, article li')).every(node => node.scrollWidth <= node.clientWidth + 1)
    ), true);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 920 });
      await page.goto(url);
      const ph = section.getByRole('article', { name: 'pH' });
      await ph.getByText('Critical', { exact: true }).waitFor();
      await section.getByRole('heading', { name: 'Recommendations', exact: true }).waitFor();
      assert.equal(await overview.getByRole('link', { name: 'View recommendations', exact: true }).count(), 1);
      assert.equal(await page.getByRole('region', { name: 'Analyze Fish Suitability' }).count(), 0);
      assert.equal(await page.getByRole('button', { name: /^(Open )?Manual test$/i }).count(), 0);
      assert.deepEqual(await section.locator('article h3').allTextContents(), ['pH', 'Dissolved Oxygen (DO)', 'Water Temperature']);
      const oxygen = section.getByRole('article', { name: 'Dissolved Oxygen (DO)' });
      await oxygen.getByText(/do not wait for fish to gasp/i).waitFor();
      const disclosure = oxygen.getByText('Why am I seeing this?', { exact: true });
      await disclosure.focus();
      await page.keyboard.press('Enter');
      await oxygen.getByText(/Application guidance range/).waitFor();
      assert.equal(await oxygen.getByRole('link', { name: /LLDA/ }).getAttribute('href'), 'https://llda.gov.ph/presence-of-algal-bloom-in-selected-areas-of-laguna-de-bay/');
      await noOverflow();
      if (!process.env.PONDSENSE_BROWSER_SKIP_SCREENSHOTS && (width === 390 || width === 1440)) await section.screenshot({
        path: `${output}/monitoring-${width}.png`,
        style: '.farmer-topbar { visibility: hidden; }'
      });
    }
    await page.getByRole('button', { name: 'Filipino', exact: true }).click();
    await section.getByRole('heading', { name: 'Natunaw na Oxygen (DO)' }).waitFor();
    await section.getByText('Siyentipiko / Opisyal na Sanggunian', { exact: true }).first().waitFor();
    await noOverflow();
    await page.getByRole('button', { name: 'English', exact: true }).click();
    scenario = 'three-sensor';
    await page.goto(url);
    await section.getByRole('article', { name: 'pH', exact: true }).waitFor();
    assert.equal(await section.getByRole('article', { name: 'Dissolved Oxygen (DO)' }).count(), 0);
    await assertBlankMetric('Dissolved Oxygen');
    scenario = 'normal';
    await page.goto(url);
    await section.getByRole('heading', { name: 'Readings within the guidance range' }).waitFor();
    assert.equal(await section.getByRole('article').count(), 0);
    assert.doesNotMatch(await section.innerText(), /Turbidity|Other sensor conditions|Previous manual assessment/);
    await section.getByRole('button', { name: 'Recommendation history' }).click();
    await section.getByText(/Manual measurement/).waitFor();
    await section.getByRole('button', { name: 'Recommendation history' }).click();

    const comparison = page.getByRole('region', { name: 'Analyze Fish Suitability' });
    const analyze = comparison.getByRole('button', { name: 'Analyze', exact: true });
    const water = comparison.getByRole('region', { name: 'Water Quality Analysis' });
    const turbidity = page.getByRole('article', { name: 'Turbidity', exact: true });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 920 });
      scenario = 'fish-comparison';
      await page.goto(url);
      await turbidity.getByText('22.50 NTU', { exact: true }).waitFor();
      await turbidity.getByText('Safe', { exact: true }).waitFor();
      await turbidity.getByText('Live', { exact: true }).waitFor();
      assert.equal(await turbidity.getAttribute('aria-description'), 'Approximate sensor NTU');
      assert.doesNotMatch(await turbidity.innerText(), /NTU not verified/i);
      assert.doesNotMatch(await turbidity.innerText(), /reference|estimated|provisional/i);
      assert.equal(await comparison.count(), 0);
      await page.goto(fishUrl);
      await comparison.getByRole('heading', { level: 1 }).and(page.locator(':focus')).waitFor();
      await water.getByText(/^Live sample:/).waitFor();
      await water.getByText('8.28', { exact: true }).waitFor();
      await water.getByText('22.50 NTU', { exact: true }).waitFor();
      assert.equal(await water.locator('.fish-result-reading').count(), 4);
      assert.equal(await comparison.getByRole('progressbar').count(), 0);
      assert.equal(await comparison.getByRole('heading', { name: 'Preliminary Assessment' }).count(), 0);
      await analyze.and(page.locator(':enabled')).press('Enter');
      await page.waitForURL('**/fish-suitability');
      await comparison.getByRole('heading', { name: 'Preliminary Assessment' }).waitFor();
      await water.getByText(/^Analyzed sample:/).waitFor();
      const ring = comparison.getByRole('progressbar', { name: 'Match' });
      assert.equal(await ring.getAttribute('aria-valuenow'), '100');
      await comparison.getByText(/2\/4 valid parameters/).waitFor();
      await comparison.getByText('22.50 NTU', { exact: true }).waitFor();
      await comparison.getByText('Estimated NTU. Not scored.', { exact: true }).waitFor();
      await comparison.getByRole('heading', { name: 'Tied for Best Match' }).waitFor();
      assert.equal(await comparison.getByRole('img').count(), 2);
      const waterBox = await water.boundingBox();
      const resultPanel = comparison.getByRole('region', { name: 'Fish Match', exact: true });
      const resultBox = await resultPanel.boundingBox();
      const readingRows = await water.locator('.fish-result-reading').evaluateAll(tiles =>
        new Set(tiles.map(tile => tile.getBoundingClientRect().top)).size);
      if (width === 1440) {
        assert.ok(waterBox.x + waterBox.width <= resultBox.x);
        assert.equal(readingRows, 1);
      } else {
        assert.ok(waterBox.y + waterBox.height <= resultBox.y);
        assert.equal(readingRows, 2);
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.fish-result-photos img')]
        .every(img => img.complete && img.naturalWidth > 0));
      assert.equal(await page.getByRole('region', { name: 'Water Quality Trends' }).count(), 0);
      assert.equal(await page.getByRole('region', { name: 'Recommendations', exact: true }).count(), 0);
      assert.equal(await page.getByText('Voltage-to-NTU calculator', { exact: true }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.getByRole('button', { name: 'Filipino', exact: true }).click();
    const translated = page.getByRole('region', { name: 'Suriin ang Tugma ng Isda' });
    await translated.getByRole('button', { name: 'Suriin Muli', exact: true }).waitFor();
    await translated.getByRole('heading', { name: 'Tabla ang Nanguna' }).waitFor();
    await translated.getByText('Tantyang NTU. Hindi kasama sa score.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'English', exact: true }).click();
    scenario = 'fish-refresh';
    await comparison.getByText('New sample available', { exact: true }).waitFor({ timeout: 12_000 });
    await comparison.getByRole('heading', { name: 'Tied for Best Match' }).waitFor();
    await water.getByText('8.28', { exact: true }).waitFor();
    assert.equal(await water.getByText('6.80', { exact: true }).count(), 0);
    await comparison.getByRole('button', { name: 'Analyze Again', exact: true }).click();
    await water.getByText('6.80', { exact: true }).waitFor();
    await comparison.getByRole('heading', { name: 'Best Matching Fish', exact: true }).waitFor();
    assert.equal(await comparison.getByRole('img', { name: 'Tilapia', exact: true }).count(), 1);
    assert.equal(await comparison.getByRole('img').count(), 1);
    assert.equal(await comparison.getByText('New sample available', { exact: true }).count(), 0);
    scenario = 'fish-critical';
    await comparison.getByText('Confirmed critical: Dissolved Oxygen', { exact: true }).waitFor({ timeout: 12_000 });
    assert.equal(await comparison.getByRole('progressbar').count(), 0);
    assert.equal(await comparison.getByRole('img').count(), 0);
    scenario = 'stale';
    await comparison.getByText('Waiting for fresh sensor readings.').waitFor({ timeout: 12_000 });
    assert.ok(await comparison.getByRole('button', { name: 'Analyze Again' }).isDisabled());
    assert.equal(await comparison.locator('time').count(), 0);
    assert.equal(await water.locator('.fish-result-reading dd strong').count(), 0);
    scenario = 'fish-refresh';
    await water.getByText(/^Live sample:/).waitFor({ timeout: 12_000 });
    await water.getByText('6.80', { exact: true }).waitFor();
    assert.equal(await comparison.getByRole('progressbar').count(), 0);
    await comparison.getByRole('button', { name: 'Back to Home' }).click();
    await page.waitForURL('**/dashboard');
    await page.getByRole('heading', { name: 'Water Quality Monitoring', exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('region', { name: 'Water Quality Trends' }).waitFor();
    scenario = 'extrapolated';
    await page.goto(url);
    await turbidity.getByText('61.79 NTU', { exact: true }).waitFor();
    await turbidity.getByText('Warning', { exact: true }).waitFor();
    assert.doesNotMatch(await turbidity.innerText(), /reference|estimated|provisional/i);
    scenario = 'estimate-critical';
    await page.goto(url);
    await turbidity.getByText('110.00 NTU', { exact: true }).waitFor();
    await turbidity.getByText('Critical', { exact: true }).waitFor();
    assert.equal(await section.getByRole('article', { name: 'Turbidity' }).count(), 0);
    scenario = 'custom-rule';
    await page.goto(url);
    await turbidity.getByText('22.50 NTU', { exact: true }).waitFor();
    await turbidity.getByText('Safe', { exact: true }).waitFor();
    scenario = 'invalid-turbidity';
    await page.goto(url);
    await deviceStatus.getByText(/Test ESP32.*Live/).waitFor();
    await assertBlankMetric('Turbidity');
    scenario = 'calibrated-safe';
    await page.goto(url);
    await turbidity.getByText('50.00 NTU', { exact: true }).waitFor();
    await turbidity.getByText('Live', { exact: true }).waitFor();
    await turbidity.getByText('Safe', { exact: true }).waitFor();
    scenario = 'calibrated-warning';
    await page.goto(url);
    await turbidity.getByText('134.00 NTU', { exact: true }).waitFor();
    await turbidity.getByText('Critical', { exact: true }).waitFor();
    scenario = 'alerts';
    await page.goto(url);
    await turbidity.getByText('Critical', { exact: true }).waitFor();
    await section.getByRole('article', { name: 'pH', exact: true }).waitFor();
    assert.doesNotMatch(await section.innerText(), /Turbidity: Not assessed/);
    for (scenario of ['stale', 'missing']) {
      await page.goto(url);
      await deviceStatus.getByText(scenario === 'stale' ? /Stale reading/ : /No upload yet/).waitFor();
      await assertBlankOverview();
      await checkBlank();
      if (scenario === 'stale') {
        await page.goto(fishUrl);
        await comparison.getByText('Waiting for fresh sensor readings.').waitFor();
        assert.equal(await analyze.isEnabled(), false);
      }
    }
    scenario = 'unassigned';
    await deviceStatus.getByText('No monitoring device is currently assigned to your fishpen.', { exact: true }).waitFor({ timeout: 12_000 });
    scenario = 'assigned-waiting';
    await deviceStatus.getByText('No upload yet', { exact: true }).waitFor({ timeout: 12_000 });
    scenario = 'assigned-live';
    await deviceStatus.getByText(/Test ESP32.*Live/).waitFor({ timeout: 12_000 });
    const livePh = overview.getByRole('article', { name: 'pH', exact: true });
    await livePh.getByText('5.00', { exact: true }).waitFor();
    assert.equal(await deviceStatus.locator('time').count(), 1);
    await assertBlankMetric('Dissolved Oxygen');
    scenario = 'assigned-updated';
    await livePh.getByText('7.42', { exact: true }).waitFor({ timeout: 12_000 });
    assert.equal(await livePh.getByText('5.00', { exact: true }).count(), 0);
    scenario = 'sensor-error';
    await deviceStatus.getByText(/Unable to verify/).waitFor({ timeout: 12_000 });
    await assertBlankOverview();
    scenario = 'assigned-offline';
    await deviceStatus.getByText(/Test ESP32.*Device offline/).waitFor({ timeout: 12_000 });
    await assertBlankOverview();
    await checkBlank();
    assert.equal(await deviceStatus.getByRole('button').count(), 0);
    scenario = 'assigned-updated';
    await livePh.getByText('7.42', { exact: true }).waitFor({ timeout: 12_000 });
    scenario = 'unassigned';
    await deviceStatus.getByText('No monitoring device is currently assigned to your fishpen.', { exact: true }).waitFor({ timeout: 12_000 });
    assert.equal(await overview.getByText(/Test ESP32/).count(), 0);
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.getByRole('navigation', { name: 'Farmer navigation' }).getByRole('link', { name: 'Analysis', exact: true }).click();
    await page.getByRole('heading', { name: 'Manual water analysis', exact: true }).waitFor();
    assert.deepEqual(writes, []);
    console.log('Passed five viewport widths, fish analysis, live-only recommendations and cards, and sensor updates, errors, and reconnection without reloading. No API writes.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

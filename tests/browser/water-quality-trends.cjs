// Local-only fixture browser check.
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5181');
const screenshots = process.env.PONDSENSE_TREND_FIXTURE_SCREENSHOTS;
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));

async function main() {
  const browser = await chromium.launch({ channel: process.env.PONDSENSE_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', hasTouch: true });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const now = Date.now();
    await page.clock.setFixedTime(new Date(now));
    const day = 86_400_000;
    const sample = (id, age, fields = {}) => {
      const time = new Date(now - age).toISOString();
      return { id, deviceId: 14, deviceName: 'Fixture ESP32', assignmentId: 'fixture-14', recordedAt: time, receivedAt: time, sampledAt: time,
        ph: 7.2, temperatureC: 27.4, dissolvedOxygen: 6.2, turbidityNtu: 30, rawValue: 2000, ...fields };
    };
    const records = [
      sample(1, 12 * day), sample(2, 3 * day),
      sample(3, 245000), sample(4, 235000, { ph: 7.4, temperatureC: 27.6, turbidityNtu: 36 }),
      sample(5, 225000, { ph: null, dissolvedOxygen: null, turbidityNtu: null, voltage: 1.628 }),
      sample(6, 215000), sample(7, 205000, { ph: 7.6 }),
      sample(8, 1100, { sampledAt: null, ph: 13 })
    ];
    let fixture = 'empty';
    let boundaryNtu = 55;
    const requestedRanges = [];
    const routeApi = route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      assert.equal(request.method(), 'GET');
      const days = Number(url.searchParams.get('days'));
      if (path === '/api/sensors/trend') requestedRanges.push(days);
      if (path === '/api/sensors/trend' && fixture === 'error') return route.fulfill({ status: 503, json: {} });
      const latest = fixture === 'boundary' ? sample(13, 1000, { turbidityNtu: boundaryNtu })
        : fixture === 'out-of-range' ? sample(12, 1000, { turbidityNtu: null, voltage: 1.628 })
        : fixture === 'partial' ? sample(9, 1000, { dissolvedOxygen: null, turbidityNtu: null, voltage: 0.5 })
        : fixture === 'critical' ? sample(10, 1000, { dissolvedOxygen: 2 })
          : fixture === 'full' ? sample(11, 1000) : fixture === 'records' ? records[6] : null;
      const responses = {
        '/api/session': { user: { id: 499, fullName: 'Test Owner', role: 'farmer', mustChangePassword: false }, fishpenAssignment: { id: 42, name: 'Test Fishpen', deviceId: 14 } },
        '/api/sensors/latest': { telemetry: latest },
        '/api/sensors/trend': days > 1 && ['records', 'out-of-range', 'empty'].includes(fixture)
          ? { days, readings: fixture === 'empty' ? [] : days === 7 ? [records[1], records[6]] : [records[0], records[1], records[6]] }
          : { ...(fixture === 'boundary' ? { days } : {}), readings: fixture === 'boundary' ? [latest] : fixture === 'records' ? records : fixture === 'out-of-range'
            ? records.map(row => ({ ...row, turbidityNtu: null, voltage: 1.628 })) : [] },
        '/api/turbidity-alert-rule': { rule: { warningFrom: 25, criticalAbove: 100, approval: 'pending' } },
        '/api/readings': { sessions: [] }
      };
      return route.fulfill({ json: responses[path] ?? {} });
    };
    await page.route('**/api/**', routeApi);
    const go = () => page.goto(new URL('/dashboard', base).href);
    const goToFish = () => page.goto(new URL('/fish-suitability', base).href);
    const trend = page.getByRole('region', { name: 'Water Quality Trends' });
    const fish = page.getByRole('region', { name: 'Analyze Fish Suitability' });
    const analyze = fish.getByRole('button', { name: 'Analyze', exact: true });
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    const text = (root, value) => root.getByText(value, { exact: true }).waitFor();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await go();
      await text(trend, 'No historical readings yet');
      assert.equal(await page.locator('.dashboard-monitor-grid article').count(), 4);
      assert.equal(await analyze.count(), 0);
      assert.ok(await noOverflow());
      if (width === 320 || width === 1440) {
        const reference = trend.locator('details').filter({ hasText: 'Water quality reference ranges' });
        await reference.locator('summary').click();
        await text(reference, '25.0\u201331.0 °C');
        await text(reference, '0\u2013100 NTU');
        await text(reference, 'Project reference');
        assert.equal(await reference.getByRole('link', { name: 'DENR Class C (freshwater)' }).count(), 3);
        assert.ok(await noOverflow());
        await reference.locator('summary').click();
      }
      if (width === 320) {
        await trend.getByRole('button', { name: '7 Days' }).click();
        await text(trend, 'No readings for this period.');
      }
    }
    fixture = 'error';
    await go();
    await text(trend, 'Historical readings unavailable.');
    fixture = 'records';
    await trend.getByRole('button', { name: 'Try again' }).click();
    await text(trend, '5 samples · PHT · Independent scales');
    await trend.getByText('1 untimed samples omitted').waitFor();
    const coverage = trend.getByText(/^Sample timestamps:/);
    const dailyCoverage = await coverage.textContent();
    assert.match(dailyCoverage, /\(PHT\)$/);
    const chart = trend.locator('svg.recharts-surface[tabindex="0"]');
    await chart.waitFor();
    assert.equal(await chart.count(), 1);
    assert.ok(await chart.locator('.recharts-line-curve').count() >= 4);
    if (screenshots) await trend.screenshot({ path: join(screenshots, 'trends-desktop-fixture.png') });
    await chart.focus();
    await page.keyboard.press('ArrowRight');
    await trend.locator('.dashboard-trend-tooltip').getByText(/27\.[46] °C/).waitFor();
    const plot = await chart.boundingBox();
    await page.touchscreen.tap(plot.x + plot.width / 2, plot.y + plot.height / 2);
    await trend.locator('.dashboard-trend-picked').getByText(/°C/).waitFor();
    await trend.getByText('View readings', { exact: true }).click();
    const rows = trend.getByRole('table');
    await text(rows, '60.65 NTU · Warning');
    await text(rows, '36.00 NTU · Safe');
    const ph = trend.getByRole('button', { name: 'pH', exact: true });
    await ph.click();
    assert.equal(await ph.getAttribute('aria-pressed'), 'false');
    await ph.click();
    assert.equal(await ph.getAttribute('aria-pressed'), 'true');
    await trend.getByRole('button', { name: '7 Days' }).click();
    await text(trend, '2 samples · PHT · Independent scales');
    await text(trend, 'Latest reading per day.');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.dashboard-trend-plot svg text'))
      .some(tick => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),/.test(tick.textContent)));
    assert.equal(await trend.locator('path.recharts-line-curve').evaluateAll(paths => paths.filter(path => path.getBBox().width > 0).length),
      0, 'no line joins days across a missing day');
    const weeklyCoverage = await coverage.textContent();
    assert.notEqual(weeklyCoverage, dailyCoverage);
    await trend.getByRole('button', { name: '30 Days' }).click();
    await text(trend, '3 samples · PHT · Independent scales');
    assert.deepEqual(requestedRanges.slice(-3), [1, 7, 30]);
    assert.notEqual(await coverage.textContent(), weeklyCoverage);
    await page.setViewportSize({ width: 390, height: 900 });
    assert.ok(await noOverflow());
    fixture = 'partial';
    await go();
    const partialTurbidity = page.getByRole('article', { name: 'Turbidity' });
    await text(partialTurbidity, '110.00 NTU');
    await text(partialTurbidity, 'Critical');
    await text(partialTurbidity, 'Live');
    const overall = page.locator('.dashboard-condition');
    await text(overall, '3/4 readings available');
    await text(overall, 'Overall status excludes turbidity');
    assert.notEqual(await overall.getAttribute('data-tone'), 'critical');
    await goToFish();
    await analyze.click();
    await text(fish, 'Preliminary Assessment');
    await text(fish, '2/3 match inputs available');
    await text(fish, '110.00 NTU');
    await text(fish.locator('.fish-result-reading').filter({ hasText: 'Turbidity' }), 'Critical');
    await text(fish, 'Calibration pending');
    assert.equal(await fish.getByRole('progressbar').count(), 1);
    await page.waitForFunction(() => {
      const images = Array.from(document.querySelectorAll('.fish-result-photos img'));
      return images.length > 0 && images.every(img => img.complete && img.naturalWidth > 0);
    });
    assert.ok(await noOverflow());
    fixture = 'full';
    await go();
    const turbidity = page.getByRole('article', { name: 'Turbidity' });
    await text(turbidity, 'Live');
    await text(turbidity, 'Safe');
    await goToFish();
    await analyze.click();
    await text(fish, 'Preliminary Assessment');
    await text(fish, '3/3 match inputs available');
    await text(fish, '30.00 NTU');
    fixture = 'critical';
    await go();
    await text(overall, '4/4 readings available');
    await text(overall, 'Overall status excludes turbidity');
    assert.equal(await overall.getAttribute('data-tone'), 'critical');
    await goToFish();
    await text(fish, 'No recommendation');
    await text(fish, 'Confirmed critical: Dissolved Oxygen');
    await analyze.click();
    await text(fish.locator('.fish-result-reading').filter({ hasText: 'Dissolved Oxygen' }), 'Critical');
    await text(fish, '3/3 match inputs available');
    assert.equal(await fish.getByRole('progressbar').count(), 0);
    assert.equal(await fish.getByRole('img').count(), 0);
    fixture = 'boundary';
    for (const [ntu, status] of [[55, 'Safe'], [55.01, 'Warning'], [100, 'Warning'], [100.01, 'Critical']]) {
      boundaryNtu = ntu;
      await go();
      await text(turbidity, `${ntu.toFixed(2)} NTU`);
      await text(turbidity, status);
      await text(overall, '4/4 readings available');
      assert.equal(await overall.getAttribute('data-tone'), 'safe');
      await trend.getByText('View readings', { exact: true }).click();
      await text(trend, 'Latest reading per 15 minutes.');
      await text(trend.getByRole('table'), `${ntu.toFixed(2)} NTU · ${status}`);
      await goToFish();
      await analyze.click();
      await text(fish, '3/3 match inputs available');
      await text(fish, `${ntu.toFixed(2)} NTU`);
      await text(fish.locator('.fish-result-reading').filter({ hasText: 'Turbidity' }), status);
      await text(fish, 'Calibration pending');
    }
    fixture = 'out-of-range';
    for (const [width, observed] of [[320, true], [390, false]]) {
      const phone = await browser.newPage({ serviceWorkers: 'block', isMobile: true, hasTouch: true,
        deviceScaleFactor: 2, viewport: { width, height: 850 } });
      phone.setDefaultTimeout(10000);
      phone.on('pageerror', e => errors.push(e.message));
      await phone.clock.setFixedTime(new Date(now + (observed ? 0 : 20_000)));
      if (!observed) await phone.addInitScript(() => {
        Object.defineProperty(window, 'ResizeObserver', { value: undefined });
        Object.defineProperty(Intl.DateTimeFormat.prototype, 'formatRange', { value: undefined });
      });
      await phone.route('**/api/**', routeApi);
      await phone.goto(new URL('/dashboard', base).href);
      const mobileTrend = phone.getByRole('region', { name: 'Water Quality Trends' });
      const mobileTurbidity = phone.getByRole('article', { name: 'Turbidity' });
      await phone.locator('.dashboard-device-line').getByText(observed ? /Fixture ESP32.*Live/ : /Stale reading/).waitFor();
      if (observed) {
        await text(mobileTurbidity, '60.65 NTU');
        await text(mobileTurbidity, 'Warning');
      } else {
        assert.equal((await mobileTurbidity.innerText()).trim(), 'Turbidity');
      }
      assert.doesNotMatch(await mobileTurbidity.innerText(), /reference|estimated|provisional/i);
      assert.equal(await mobileTrend.getByText(/No calibrated/).count(), 0);
      const svg = mobileTrend.locator('svg.recharts-surface[tabindex="0"]');
      await svg.scrollIntoViewIfNeeded();
      if (screenshots && width === 390) {
        await mobileTrend.screenshot({ path: join(screenshots, 'trends-mobile-fixture.png') });
        await svg.scrollIntoViewIfNeeded();
      }
      await phone.waitForFunction(() => new Set(Array.from(document.querySelectorAll('.dashboard-trend-plot path.recharts-line-curve'))
        .filter(path => path.getBBox().width > 0).map(path => path.getAttribute('stroke'))).size === 4);
      const box = await svg.boundingBox();
      assert.ok(box.width > 240 && box.width <= width && box.height >= 200, JSON.stringify(box));
      const spans = await svg.locator('path.recharts-line-curve').evaluateAll(paths => [...new Set(paths.map(path => path.getAttribute('stroke')))]
        .map(stroke => paths.filter(path => path.getAttribute('stroke') === stroke).map(path => path.getBBox()).filter(box => box.width > 0)
          .reduce(([min, max], bounds) => [Math.min(min, bounds.y), Math.max(max, bounds.y + bounds.height)], [Infinity, -Infinity]))
        .sort(([a], [b]) => a - b));
      assert.equal(spans.length, 4);
      assert.ok(spans.slice(1).every(([min], index) => spans[index][1] < min), JSON.stringify(spans));
      await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await text(mobileTrend.locator('.dashboard-trend-picked'), '60.65 NTU · Warning');
      for (const name of ['pH', 'Dissolved Oxygen (mg/L)', 'Temperature (°C)']) {
        const toggle = mobileTrend.getByRole('button', { name, exact: true });
        await toggle.tap();
        assert.equal(await toggle.getAttribute('aria-pressed'), 'false', name);
      }
      await text(mobileTrend, 'Turbidity NTU is a sensor estimate.');
      await phone.waitForFunction(() => Array.from(document.querySelectorAll('.dashboard-trend-plot .recharts-line-curve[stroke="#157047"]'))
        .some(path => path.getTotalLength() > 0 && getComputedStyle(path).strokeDasharray === 'none'));
      assert.ok(await svg.locator('circle[fill="#157047"]').count() > 0);
      assert.equal(await mobileTrend.getByText('No valid readings for the selected period and parameters.').count(), 0);
      await text(mobileTrend, '5 samples · PHT');
      await mobileTrend.getByRole('button', { name: '7 Days' }).tap();
      await text(mobileTrend, '2 samples · PHT');
      await phone.setViewportSize({ width: width + 40, height: 850 });
      await phone.waitForFunction(oldWidth => document.querySelector('.dashboard-trend-plot svg.recharts-surface')?.clientWidth > oldWidth, box.width);
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await phone.close();
    }
    assert.deepEqual(errors, []);
    console.log('Combined chart, separate traces, time filters, keyboard and tap values, mobile fallback sizing, calibration status and fish ranking passed. No writes.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');

const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5188');
const screenshots = process.env.PONDSENSE_NAV_SCREENSHOTS;
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
const links = ['Home', 'Analysis', 'Session History', 'Harvest', 'Account & Settings'];

async function main() {
  const browser = await chromium.launch({ channel: process.env.PONDSENSE_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    let name = 'Example';
    await page.route('**/api/**', route => {
      assert.equal(route.request().method(), 'GET');
      const response = {
        '/api/session': { user: { id: 42, fullName: 'Test Farmer', role: 'farmer' }, fishpenAssignment: { id: 7, name, deviceId: null } },
        '/api/sensors/latest': { telemetry: null },
        '/api/sensors/trend': { readings: [] },
        '/api/readings': { sessions: [] }
      };
      return route.fulfill({ json: response[new URL(route.request().url()).pathname] ?? {} });
    });
    const pen = page.locator('.farmer-topbar-pen');
    const sidebar = page.locator('.farmer-nav');
    const toggle = page.getByRole('button', { name: 'Open menu', exact: true });
    const drawer = page.getByRole('dialog', { name: 'Farmer navigation' });
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    for (const width of [320, 390, 768, 900, 901, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      name = width === 320 ? 'Northwest Demonstration Fishpen Twenty Seven' : 'Example';
      await page.goto(new URL('/dashboard', base).href);
      await pen.getByText(name, { exact: true }).waitFor();
      assert.equal(await pen.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(226, 244, 238)');
      assert.ok(await noOverflow(), `Header overflow at ${width}px`);
      if (width > 900) {
        await sidebar.getByRole('link', { name: 'Home', exact: true }).waitFor();
        assert.equal(await toggle.count(), 0);
        if (screenshots && width === 1440) await page.screenshot({ path: join(screenshots, 'desktop.png') });
        continue;
      }
      assert.equal(await sidebar.isVisible(), false);
      await toggle.tap();
      await drawer.waitFor();
      const bounds = await drawer.boundingBox();
      assert.equal(bounds.x, 0);
      assert.equal(bounds.y, 0);
      assert.equal(bounds.height, 800);
      assert.ok(bounds.width <= width - 44);
      assert.ok(await noOverflow());
      for (const link of links) await drawer.getByRole('link', { name: link, exact: true }).waitFor();
      assert.equal(await drawer.getByRole('link', { name: 'Home', exact: true }).getAttribute('aria-current'), 'page');
      await drawer.getByRole('link', { name: 'Device & SMS Settings' }).waitFor();
      await drawer.getByRole('button', { name: 'Logout' }).waitFor();
      if (screenshots && width === 390) await page.screenshot({ path: join(screenshots, 'mobile-sidebar.png') });
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.ok(await toggle.evaluate(el => document.activeElement === el));
      await toggle.tap();
      await page.touchscreen.tap(width - 10, 40);
      await drawer.waitFor({ state: 'hidden' });
      await toggle.tap();
      await drawer.getByRole('button', { name: 'Close' }).tap();
      await drawer.waitFor({ state: 'hidden' });
      if (screenshots && width === 390) await page.screenshot({ path: join(screenshots, 'mobile.png') });
      await toggle.tap();
      await drawer.getByRole('link', { name: 'Session History' }).tap();
      await page.waitForURL('**/history');
      await drawer.waitFor({ state: 'hidden' });
      await toggle.tap();
      assert.equal(await drawer.getByRole('link', { name: 'Session History' }).getAttribute('aria-current'), 'page');
      await page.setViewportSize({ width: 1024, height: 800 });
      await drawer.waitFor({ state: 'hidden' });
      assert.equal(await sidebar.getByRole('link', { name: 'Session History' }).getAttribute('aria-current'), 'page');
    }
    console.log('Passed mobile sidebar, focus, navigation, breakpoint, and fishpen highlight at six widths.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

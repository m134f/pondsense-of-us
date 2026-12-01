const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');

const base = new URL(process.env.PONDSENSE_BROWSER_URL || 'http://127.0.0.1:5188');
const screenshots = process.env.PONDSENSE_NAV_SCREENSHOTS;
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
const links = ['Home', 'Fish Suitability', 'Analysis', 'Session History', 'Harvest', 'Account & Settings'];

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
    const close = drawer.getByRole('button', { name: 'Close', exact: true });
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const checkBrand = async (brand, expectedSize) => {
      const logo = brand.locator('img');
      await logo.evaluate(img => img.decode());
      const image = await logo.boundingBox();
      const link = await brand.boundingBox();
      assert.equal(image.width, expectedSize);
      assert.equal(image.height, expectedSize);
      assert.ok(image.x >= link.x && image.x + image.width <= link.x + link.width);
      assert.ok(image.y >= link.y && image.y + image.height <= link.y + link.height);
      return link;
    };
    for (const width of [320, 390, 768, 900, 901, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      name = width === 320 ? 'Northwest Demonstration Fishpen Twenty Seven' : 'Example';
      await page.goto(new URL('/dashboard', base).href, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await pen.getByText(name, { exact: true }).waitFor();
      assert.equal(await pen.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(226, 244, 238)');
      assert.ok(await noOverflow(), `Header overflow at ${width}px`);
      if (width > 900) {
        await sidebar.getByRole('link', { name: 'Home', exact: true }).waitFor();
        const fish = sidebar.getByRole('link', { name: 'Fish Suitability', exact: true });
        assert.equal(await fish.getAttribute('href'), '/fish-suitability');
        await sidebar.getByRole('link', { name: 'Account & Settings', exact: true }).waitFor();
        await checkBrand(sidebar.locator('.farmer-brand'), 28);
        assert.equal(await toggle.count(), 0);
        if (screenshots && width === 1440) await page.screenshot({ path: join(screenshots, 'desktop.png') });
        if (width === 1440) {
          await fish.click();
          await page.waitForURL('**/fish-suitability');
          await page.getByRole('heading', { level: 1, name: 'Analyze Fish Suitability' }).waitFor();
          assert.equal(await fish.getAttribute('aria-current'), 'page');
          await page.reload();
          await page.getByRole('heading', { level: 1, name: 'Analyze Fish Suitability' }).waitFor();
        }
        continue;
      }
      assert.equal(await sidebar.isVisible(), false);
      const topbarBrand = page.locator('.farmer-topbar-brand .farmer-brand');
      const topbarBrandBox = await checkBrand(topbarBrand, 28);
      assert.ok(topbarBrandBox.x + topbarBrandBox.width <= (await pen.boundingBox()).x);
      await toggle.tap();
      await drawer.waitFor();
      await close.and(page.locator(':focus')).waitFor();
      const bounds = await drawer.boundingBox();
      assert.equal(bounds.x, 0);
      assert.equal(bounds.y, 0);
      assert.equal(bounds.height, 800);
      assert.ok(bounds.width <= width - 44);
      assert.ok(await noOverflow());
      const drawerBrand = await checkBrand(drawer.locator('.farmer-brand'), 32);
      assert.ok(drawerBrand.x + drawerBrand.width < (await close.boundingBox()).x);
      for (const link of links) await drawer.getByRole('link', { name: link, exact: true }).waitFor();
      assert.equal(await drawer.getByRole('navigation').getByRole('link').count(), links.length);
      assert.equal(await drawer.getByRole('link', { name: 'Home', exact: true }).getAttribute('aria-current'), 'page');
      assert.equal(await drawer.getByRole('link', { name: /Device.*SMS/ }).count(), 0);
      await drawer.getByRole('button', { name: 'Logout' }).waitFor();
      if (screenshots && width === 390) await page.screenshot({ path: join(screenshots, 'mobile-sidebar.png') });
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.ok(await toggle.evaluate(el => document.activeElement === el));
      await toggle.tap();
      await page.touchscreen.tap(width - 10, 40);
      await drawer.waitFor({ state: 'hidden' });
      await toggle.tap();
      await close.tap();
      await drawer.waitFor({ state: 'hidden' });
      if (screenshots && width === 390) await page.screenshot({ path: join(screenshots, 'mobile.png') });
      if (width === 390) {
        await toggle.tap();
        await drawer.getByRole('link', { name: 'Fish Suitability', exact: true }).tap();
        await page.waitForURL('**/fish-suitability');
        await page.getByRole('heading', { level: 1, name: 'Analyze Fish Suitability' }).waitFor();
        await drawer.waitFor({ state: 'hidden' });
        await toggle.tap();
        assert.equal(await drawer.getByRole('link', { name: 'Fish Suitability', exact: true }).getAttribute('aria-current'), 'page');
        await drawer.getByRole('link', { name: 'Home', exact: true }).tap();
        await page.waitForURL('**/dashboard');
        await page.getByRole('region', { name: 'Water Quality Trends' }).waitFor();
        await toggle.tap();
        await drawer.getByRole('link', { name: 'Account & Settings', exact: true }).tap();
        await page.waitForURL('**/profile');
        await page.getByRole('heading', { name: 'Account & Settings', exact: true }).waitFor();
        await page.getByRole('heading', { name: 'SMS Notifications', exact: true }).waitFor();
        await drawer.waitFor({ state: 'hidden' });
      }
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
    console.log('Passed Fish Suitability routing, returning to Home graphs, drawer focus, logo fit, and fishpen highlight at six widths.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

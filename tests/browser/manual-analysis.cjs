// Run with Vite (port 5175 by default) and PONDSENSE_PLAYWRIGHT pointing to a Playwright installation.
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 }, serviceWorkers: 'block' });
    const saved = new Map();
    const posts = [];
    let loseResponse = true;
    let historyUnavailable = false;
    const previous = Array.from({ length: 12 }, (_, index) => ({
      id: String(100 + index), inputMode: 'manual', timestamp: `10/${20 - index}/2026, 8:00:00 AM`,
      recordedAt: `2026-10-${String(20 - index).padStart(2, '0')}T00:00:00Z`,
      ph: 7.2, temperature: null, dissolvedOxygen: index === 11 ? 6 : null, turbidity: index === 11 ? 42 : null, ammonia: null, bestFish: '', score: null
    }));
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (req.method() !== 'GET') {
        posts.push({ path, body: req.postDataJSON() });
        assert.equal(path, '/api/readings', 'manual test must not call other write endpoints');
        const { manualSaveTime, ...values } = posts.at(-1).body;
        const key = JSON.stringify([manualSaveTime, values]);
        if (!saved.has(key)) saved.set(key, { id: String(saved.size + 1), inputMode: 'manual', timestamp: `11/22/2026, 8:00:0${saved.size} AM`, recordedAt: manualSaveTime, ph: null, temperature: null, dissolvedOxygen: null, turbidity: null, ammonia: null, bestFish: '', score: null, ...values });
        if (loseResponse) { loseResponse = false; return route.abort(); }
        return route.fulfill({ json: { saved: true, session: saved.get(key) } });
      }
      if (path === '/api/readings' && historyUnavailable) return route.fulfill({ status: 503, json: {} });
      const responses = {
        '/api/session': { user: { id: 499, fullName: 'Test Owner', role: 'farmer', mustChangePassword: false }, fishpenAssignment: { id: 42, name: 'Test Fishpen', deviceId: 14 } },
        '/api/readings': { sessions: [...saved.values(), ...previous] },
        '/api/sensors/latest': { telemetry: null },
        '/api/sensors/trend': { readings: [] }
      };
      return route.fulfill({ json: responses[path] ?? {} });
    });
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const button = name => page.getByRole('button', { name, exact: true });
    const field = pattern => page.getByRole('textbox', { name: pattern });
    const matchScores = page.locator('.manual-ranking progress.manual-fish-progress');
    const confirmation = page.getByRole('dialog', { name: 'Are you sure you want to save this manual test?' });
    const confirmSave = () => confirmation.getByRole('button', { name: 'Analyze and save', exact: true }).click();
    const dismissAlert = async (title, message, focus) => {
      const dialog = page.getByRole('dialog', { name: title });
      await dialog.getByText(message, { exact: true }).waitFor();
      assert.equal(await dialog.getByRole('button', { name: 'OK', exact: true }).count(), 1);
      await dialog.getByRole('button', { name: 'OK', exact: true }).press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      await focus.and(page.locator(':focus')).waitFor();
    };
    const review = async () => {
      await button('Review measurements').click();
      await page.getByText('Review the measurements above before continuing.').waitFor();
      const warnings = page.getByRole('checkbox', { name: 'I have checked the measurements with warnings.' });
      if (await warnings.count()) await warnings.check();
    };
    await page.goto(new URL('/analysis', process.env.PONDSENSE_BROWSER_URL || 'http://localhost:5175').href);
    await field(/^pH$/).waitFor();
    assert.equal(await page.locator('.manual-water-form').getByRole('textbox').count(), 2);
    assert.equal(await field(/^Dissolved Oxygen|^Calibrated Turbidity/).count(), 0);
    await button('Clear').click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await field(/^pH$/).fill('7.2');
    await field(/^Temperature/).fill('26');
    await button('Clear').click();
    const clearConfirmation = page.getByRole('dialog', { name: 'Clear unsaved measurements?' });
    await clearConfirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await clearConfirmation.waitFor({ state: 'hidden' });
    assert.equal(await field(/^pH$/).inputValue(), '7.2');
    assert.equal(await field(/^Temperature/).inputValue(), '26');
    await button('Clear').click();
    await clearConfirmation.getByRole('button', { name: 'Clear measurements', exact: true }).click();
    await clearConfirmation.waitFor({ state: 'hidden' });
    assert.equal(await field(/^pH$/).inputValue(), '');
    assert.equal(await field(/^Temperature/).inputValue(), '');
    assert.equal(posts.length, 0);
    await button('Review measurements').click();
    await dismissAlert('No measurements entered', 'Enter at least one measurement.', field(/^pH$/));
    await field(/^pH$/).fill('abc');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await button('Review measurements').click();
    await dismissAlert('Check pH', 'Enter numbers only, for example 7.2.', field(/^pH$/));
    await field(/^pH$/).fill('15');
    await button('Review measurements').click();
    await dismissAlert('Check pH', 'Enter a number between 0 - 14.', field(/^pH$/));
    assert.equal(await page.locator('#manual-error-ph').textContent(), 'Enter a number between 0 - 14.');
    assert.equal(posts.length, 0);
    await field(/^pH$/).fill('9');
    await field(/^Temperature/).fill('35');
    await review();
    assert.equal(posts.length, 0);
    await page.locator('form').filter({ hasText: 'Manual water analysis' }).evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    await confirmation.getByText('pH: 9', { exact: false }).waitFor();
    await confirmation.getByText('Temperature: 35 \u00b0C', { exact: false }).waitFor();
    await confirmation.getByText('This test will be saved to Session History.', { exact: false }).waitFor();
    assert.equal(await page.locator('.swal2-popup.swal2-modal').count(), 1);
    assert.equal(posts.length, 0);
    const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
    await cancel.and(page.locator(':focus')).waitFor();
    await cancel.click();
    await confirmation.waitFor({ state: 'hidden' });
    await button('Confirm and analyze').and(page.locator(':focus')).waitFor();
    assert.equal(posts.length, 0);
    await button('Confirm and analyze').click();
    await confirmSave();
    await dismissAlert('Save not confirmed', 'Could not confirm the save. Please try again.', button('Confirm and analyze'));
    await page.getByText('Could not confirm the save. Please try again.', { exact: true }).waitFor();
    const savedToast = page.locator('.swal2-toast.swal2-icon-success').getByText('Manual test saved to Session History.', { exact: true });
    assert.equal(await savedToast.count(), 0);
    assert.equal(posts.length, 1);
    await button('Confirm and analyze').click();
    await confirmSave();
    await savedToast.waitFor();
    const toastRect = await savedToast.boundingBox();
    assert.ok(toastRect.x >= 0 && toastRect.x + toastRect.width <= page.viewportSize().width);
    await page.getByText('2 of 2 measured').waitFor();
    assert.deepEqual(posts[0], posts[1]);
    assert.equal(saved.size, 1);
    assert.equal(Object.hasOwn(posts[1].body, 'dissolvedOxygen'), false);
    assert.equal(Object.hasOwn(posts[1].body, 'turbidity'), false);
    await page.getByText('No match on measured parameters').waitFor();
    assert.equal(await page.getByText('0 of 2 measurements in range').count(), 2);
    assert.deepEqual(await matchScores.evaluateAll(bars => bars.map(bar => bar.value)), [0, 0]);
    const phAction = page.getByRole('article', { name: 'pH' });
    await phAction.getByText('Why does this matter?').press('Enter');
    await page.getByText(/Manual Test in-range values/).first().waitFor();
    await noOverflow();
    await button('Start another test').click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await field(/^pH$/).inputValue(), '');
    await field(/^pH$/).fill('0');
    await review();
    assert.equal(posts.length, 2);
    await button('Confirm and analyze').click();
    await confirmation.getByText('pH: 0', { exact: false }).waitFor();
    await confirmation.getByText('Temperature: Not measured', { exact: false }).waitFor();
    await confirmSave();
    await page.getByText('1 of 2 measured').waitFor();
    await page.getByText('No stocking recommendation', { exact: true }).waitFor();
    assert.equal(await page.locator('.manual-ranking').count(), 1);
    assert.deepEqual(await matchScores.evaluateAll(bars => bars.map(bar => bar.value)), []);
    assert.equal(posts[2].body.ph, 0);
    assert.equal(Object.hasOwn(posts[2].body, 'temperature'), false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await button('Filipino').click();
    await page.getByText('1 sa 2 nasukat').waitFor();
    await noOverflow();
    await button('English').click();
    await button('Monitoring').click();
    await page.getByRole('heading', { name: 'Recommendations', exact: true }).waitFor();
    await page.getByRole('article', { name: 'Dissolved Oxygen', exact: true }).waitFor();
    await page.getByRole('article', { name: 'Turbidity', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^(Open )?Manual test$/i }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: /^Preliminary Assessment/ }).count(), 0);
    assert.equal(posts.length, 3);
    await page.reload();
    await page.getByRole('heading', { name: 'Water Quality Monitoring' }).waitFor();
    await page.getByRole('link', { name: 'Session History' }).click();
    await page.getByText('14 of 14 records shown', { exact: true }).waitFor();
    const historyRow = timestamp => page.getByRole('row').filter({ hasText: timestamp });
    const criticalRow = historyRow('11/22/2026, 8:00:01 AM');
    await criticalRow.getByText('Critical', { exact: true }).waitFor();
    await criticalRow.getByText('No recommendation', { exact: true }).waitFor();
    const oldRow = historyRow(previous.at(-1).timestamp);
    await oldRow.getByRole('cell', { name: '6', exact: true }).waitFor();
    await oldRow.getByRole('cell', { name: /^42\b/ }).waitFor();
    await page.getByRole('link', { name: 'Analysis', exact: true }).click();
    await page.getByRole('heading', { name: 'Manual water analysis' }).waitFor();
    historyUnavailable = true;
    await field(/^pH$/).fill('7.2');
    await review();
    await button('Filipino').click();
    await button('Kumpirmahin at suriin').click();
    const filipinoConfirmation = page.getByRole('dialog', { name: 'Sigurado ka bang i-save ang manual test?' });
    await filipinoConfirmation.getByText('Temperatura: Hindi nasukat', { exact: false }).waitFor();
    await page.keyboard.press('Escape');
    await filipinoConfirmation.waitFor({ state: 'hidden' });
    assert.equal(posts.length, 3);
    await button('Kumpirmahin at suriin').click();
    await filipinoConfirmation.getByRole('button', { name: 'Suriin at i-save', exact: true }).click();
    await page.locator('.swal2-toast.swal2-icon-success').getByText('Nai-save ang manual test sa Session History.').waitFor();
    await button('English').click();
    await page.getByText(/Tied for top match:.*Bangus.*Tilapia/).waitFor();
    assert.deepEqual(await matchScores.evaluateAll(bars => bars.map(bar => bar.value)), [100, 100]);
    await page.getByRole('link', { name: 'Session History' }).click();
    await page.getByText(/Could not refresh session history/).waitFor();
    await page.getByText('15 of 15 records shown', { exact: true }).waitFor();
    const tiedRow = historyRow('11/22/2026, 8:00:02 AM');
    await tiedRow.getByText('Preliminary assessment · measured values only', { exact: true }).waitFor();
    await tiedRow.getByText('Measured values in range', { exact: true }).waitFor();
    await tiedRow.getByText(/Preliminary match:.*Bangus.*Tilapia/).waitFor();
    await tiedRow.getByText('100%', { exact: true }).waitFor();
    await tiedRow.getByRole('button', { name: /View record/ }).click();
    const detail = page.getByRole('dialog', { name: 'Measurement Record' });
    await detail.getByText('DO and turbidity were not measured. This does not confirm overall water safety.', { exact: true }).waitFor();
    assert.equal(await detail.locator('dl dd').filter({ hasText: /^0$/ }).count(), 0);
    await detail.getByRole('button', { name: 'Close', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 900 });
    await page.getByText(/Preliminary match:.*Bangus.*Tilapia/).first().waitFor();
    await noOverflow();
    console.log('Passed manual analysis confirmation, Cancel and Escape, focus, duplicate submission guard, retry, missing/zero values, ranking, history, Filipino, and Monitoring separation.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

// Local UI test. Every response and credential is a fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PONDSENSE_PLAYWRIGHT || 'playwright');

const base = process.env.PONDSENSE_BROWSER_URL || 'http://localhost:5175';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const output = 'outputs/shared-hardware';
const now = new Date().toISOString();
const farmer = { id: 2, role: 'farmer', fullName: 'Sample Farmer', phone: '+639111111111', accountStatus: 'ACTIVE', fishpenName: 'Cuyab Demonstration Pen', deviceId: 14 };
const other = { ...farmer, id: 3, fullName: 'Other Farmer', phone: '+639222222222', fishpenName: 'Other Pen', deviceId: 17 };
const unused = { ...farmer, id: 4, fullName: 'Unused Farmer', phone: '+639333333333', fishpenName: 'Empty Pen', deviceId: null, accountStatus: 'SUSPENDED' };
const sampleAssignment = 'aaaaaaaa-1234-4321-1234-123456789abc';
const otherAssignment = 'bbbbbbbb-1234-4321-1234-123456789abc';
const monitor = { id: 1, credentialDeviceId: 14, name: 'Shared ESP32', chipId: '001122AABBCC', farmer: farmer.fullName,
  fishpen: farmer.fishpenName, fishpenId: 9, assignmentId: sampleAssignment, status: 'Online', lastUpload: now, active: 1 };
const hardware = [monitor];
const tilapia = { id: 5, name: 'Tilapia', optimal_ph_min: '6.5', optimal_ph_max: '8.5', optimal_temp_min: 25, optimal_temp_max: 32,
  optimal_do_min: 5, optimal_do_max: 8, optimal_turb_min: 25, optimal_turb_max: 100, max_ammonia: '0.0500' };
const fish = [tilapia, { id: 'mamali', name: 'Mamali', validationPending: true }, { ...tilapia, id: 6, name: 'Bangus (Milkfish)' }];
const past = new Date(Date.now() - 2 * 86_400_000).toISOString();
const assessment = (source, status, assessedAt) => ({
  source, status, assessedAt, sampledAt: source === 'sensor' ? assessedAt : null,
  receivedAt: assessedAt, previousAssignment: false
});
const qualityReport = {
  updatedAt: now, totals: { safe: 1, warning: 1, critical: 1, noData: 3 },
  farmers: [
    { id: 2, name: farmer.fullName, fishpenName: farmer.fishpenName, latest: assessment('sensor', 'warning', past), counts: { safe: 3, warning: 2, critical: 0 } },
    { id: 3, name: other.fullName, fishpenName: other.fishpenName, latest: assessment('manual', 'critical', now), counts: { safe: 0, warning: 0, critical: 1 } },
    { id: 4, name: unused.fullName, fishpenName: unused.fishpenName, latest: assessment('manual', 'safe', now), counts: { safe: 1, warning: 0, critical: 0 } },
    ...[5, 6, 7].map(id => ({ id, name: 'No Data Farmer ' + id, fishpenName: null, latest: null, counts: { safe: 0, warning: 0, critical: 0 } }))
  ]
};

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1440, height: 900 } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [], reads = [], writes = [];
    let overviewUnavailable = true;
    let unusedDeleted = false;
    let failCreation = true;
    let failDatedReport = false;
    const dateRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (method === 'GET') reads.push(url.pathname);
      else writes.push([method, url.pathname, request.postDataJSON()]);
      if (url.pathname === '/api/admin/overview' && overviewUnavailable) return route.fulfill({ status: 503, json: { message: 'Overview temporarily unavailable.' } });
      if (url.pathname === '/api/admin/farmer-water-quality' && url.search) {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        dateRequests.push({ from, to });
        if (failDatedReport) return route.fulfill({ status: 503, json: { message: 'Dated records temporarily unavailable.' } });
        return route.fulfill({ json: {
          ...qualityReport, range: { from, to }, totals: { safe: 1, warning: 0, critical: 0, noData: 1 },
          farmers: [
            { ...qualityReport.farmers[0], latest: assessment('manual', 'safe', `${from}T02:15:00Z`), counts: { safe: 1, warning: 0, critical: 0 } },
            { ...qualityReport.farmers[1], latest: null, counts: { safe: 0, warning: 0, critical: 0 } }
          ]
        } });
      }
      if (url.pathname === '/api/admin/owners' && method === 'POST' && failCreation) {
        failCreation = false;
        return route.fulfill({ status: 409, json: { message: 'A farmer account already uses this mobile number.' } });
      }
      if (url.pathname === '/api/admin/users/2/status' && method === 'PATCH') farmer.accountStatus = request.postDataJSON().status;
      if (method === 'DELETE' && url.pathname === '/api/admin/owners/2') {
        return route.fulfill({ status: 409, json: { message: 'Unassign the ESP32 in Monitoring Device before deleting this farmer.' } });
      }
      if (method === 'DELETE' && url.pathname === '/api/admin/owners/4') {
        assert.deepEqual(request.postDataJSON(), { confirm: 'DELETE' });
        unusedDeleted = true;
        return route.fulfill({ json: { deleted: true } });
      }
      if (url.pathname === '/api/admin/hardware' && method === 'POST') {
        hardware.push({ ...monitor, id: 2, chipId: '001122AABBEE', name: 'Fixture spare', assignmentId: null, farmer: null, fishpen: null, fishpenId: null, lastUpload: null, status: 'Unassigned' });
        return route.fulfill({ status: 201, json: { hardwareId: 2, deviceKey: 'fixture-device-key' } });
      }
      if (url.pathname.endsWith('/hardware/1/unassign')) Object.assign(monitor, { assignmentId: null, lastUpload: null, farmer: null, fishpen: null, fishpenId: null, status: 'Unassigned' });
      if (url.pathname.endsWith('/hardware/1/assign')) Object.assign(monitor, { assignmentId: otherAssignment, farmer: other.fullName, fishpen: other.fishpenName, fishpenId: 10, lastUpload: null, status: 'Offline' });
      const responses = {
        '/api/admin/session': { admin: { id: 1, role: 'admin', fullName: 'Sample Administrator' } },
        '/api/admin/login': { fixtureSession: true },
        '/api/admin/overview': { counts: { farmers: 2, sensorReadings: 142, criticalToday: 7, smsToday: 3 },
          devices: { online: 1, offline: 1, never: 1, inactive: 1, assigned: 1 },
          activity: [{ id: 1, kind: 'upload', happened_at: now, label: 'Hidden fixture activity', device_id: 14 }] },
        '/api/admin/farmer-water-quality': qualityReport,
        '/api/admin/users': { users: [farmer, other, ...(unusedDeleted ? [] : [unused])] },
        '/api/admin/owners': { temporaryPassword: 'fixture-password' },
        '/api/admin/hardware': { hardware, uploadsEnabled: true },
        '/api/admin/hardware/fishpens': { fishpens: [{ ownerId: 2, farmer: farmer.fullName, fishpenId: 9, fishpen: farmer.fishpenName },
          { ownerId: 3, farmer: other.fullName, fishpenId: 10, fishpen: other.fishpenName }] },
        '/api/admin/hardware/1/unassign': { saved: true },
        '/api/admin/hardware/1/assign': { assignmentId: otherAssignment },
        '/api/admin/hardware/1/key': { hardwareId: 1, deviceKey: 'fixture-replacement-key' },
        '/api/admin/owners/2/reset-password': { temporaryPassword: 'fixture-reset' },
        '/api/admin/logs': { logs: [{ id: 4, user_id: 2, full_name: farmer.fullName, recorded_at: now, ph: 9, ammonia: 0.5, status: null },
          { id: 5, user_id: 3, full_name: other.fullName, recorded_at: now, ph: 8 }] },
        '/api/admin/water-sms': { logs: [{ id: 8, owner_user_id: 2, log_type: 'incident', fishpen_name: farmer.fishpenName, status: 'accepted' },
          { id: 9, owner_user_id: 3, log_type: 'incident', fishpen_name: other.fishpenName, status: 'failed' }] },
        '/api/admin/alerts': { alerts: [{ id: 6, user_id: 2, full_name: farmer.fullName, sms_status: 'skipped' }] },
        '/api/admin/planning-sms': { logs: [{ id: 7, owner_user_id: 2, full_name: farmer.fullName, status: 'sent' }] },
        '/api/admin/thresholds': { fish },
        '/api/admin/security/devices': { devices: [{ id: 21, label: 'Admin laptop', last_used_at: now, revoked_at: null,
          credential_policy: 'device-bound', backup_eligible: 0, backed_up: 0 }], currentCredentialId: 21, maxCredentials: 2 },
        '/api/admin/security/enroll/approve': { approved: true },
        '/api/admin/logout': { ok: true }
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });

    const go = path => page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const nav = page.getByRole('navigation', { name: 'Admin navigation' });
    const open = name => nav.getByRole('link', { name, exact: true }).click();
    const toast = (message, icon = 'success') => page.locator(`.swal2-toast.swal2-icon-${icon}`).getByText(message, { exact: true });
    const screenshots = !process.env.PONDSENSE_BROWSER_SKIP_SCREENSHOTS;
    const save = name => screenshots && page.screenshot({ path: output + '/' + name + '.png', fullPage: true, animations: 'disabled' });
    if (screenshots) fs.mkdirSync(output, { recursive: true });

    await go('/admin/login');
    await page.getByLabel('Admin password').fill('fixture-only');
    await page.getByLabel('Admin PIN').fill('0000');
    await page.getByRole('button', { name: 'Login to Admin' }).click();
    await page.getByRole('alert').getByText('Overview temporarily unavailable.').waitFor();
    overviewUnavailable = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    const monitoring = page.getByRole('region', { name: 'Monitoring Device' });
    await monitoring.getByText('Online', { exact: true }).waitFor();
    await monitoring.getByText('1 device', { exact: true }).waitFor();
    await monitoring.getByText(farmer.fullName, { exact: true }).waitFor();
    await monitoring.locator(`time[datetime="${now}"]`).waitFor();
    await page.getByText('2 total farmers', { exact: true }).waitFor();
    assert.deepEqual(await nav.getByRole('link').allTextContents().then(rows => rows.map(s => s.trim())), ['Dashboard', 'Users', 'Fish Ranges']);
    assert.equal((await page.locator('.admin-sidebar').boundingBox()).width, 180);
    assert.ok(await page.locator('.admin-sidebar-footer').getByRole('button', { name: 'Logout' }).isVisible());
    const noDashboardShortcuts = async () => {
      assert.equal(await page.getByText('Quick actions', { exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: /^(Create farmer account|Manage devices|Configure thresholds)$/i }).count(), 0);
    };
    await noDashboardShortcuts();
    assert.equal(await page.getByText(/Sensor Readings|Critical Alerts Today|Recent Activity|SMS Accepted|Farmer Dashboard|Danger Zone/).count(), 0);
    const quality = page.getByRole('region', { name: 'Farmer Water Quality Records', exact: true }).filter({ has: page.getByRole('heading', { name: 'Farmer Water Quality Records' }) });
    const deviceLayout = () => monitoring.evaluate(card => {
      const rect = selector => card.querySelector(selector).getBoundingClientRect();
      const facts = Array.from(card.querySelectorAll('.admin-monitoring-facts > div'), fact => fact.getBoundingClientRect().top);
      const actions = rect('.admin-monitoring-actions');
      const actionRows = new Set(Array.from(card.querySelectorAll('.admin-monitoring-actions > button'), button => button.getBoundingClientRect().top)).size;
      const settings = rect('.admin-monitoring-advanced summary');
      return { factRows: new Set(facts).size, actionRows, actionsTop: actions.top, actionsBottom: actions.bottom, settingsTop: settings.top };
    });
    const desktopLayout = await deviceLayout();
    assert.equal(desktopLayout.factRows, 1);
    assert.equal(desktopLayout.actionsTop, desktopLayout.settingsTop);
    assert.ok((await quality.getByRole('heading').boundingBox()).y < 425, 'quality records start near the top of the desktop dashboard');
    const qualityTable = quality.getByRole('table', { name: 'Farmer water quality records' });
    await qualityTable.getByText('Outdated', { exact: true }).waitFor();
    await quality.getByText('Statuses reflect measured values only. Manual assessments are preliminary and do not confirm overall water safety.', { exact: true }).waitFor();
    const preliminaryRow = qualityTable.getByRole('row').filter({ hasText: unused.fullName });
    await preliminaryRow.getByText('Manual (preliminary)', { exact: true }).waitFor();
    await preliminaryRow.getByText('Measured values in range', { exact: true }).waitFor();
    assert.deepEqual(await quality.locator('.admin-quality-totals dd').allTextContents(), ['1', '1', '1', '3']);
    assert.equal(await quality.getByRole('row').count(), 6);
    await quality.getByRole('button', { name: 'Next page' }).click();
    await qualityTable.getByText('No Data Farmer 7', { exact: true }).waitFor();
    await quality.getByRole('combobox', { name: 'Filter by water quality status' }).selectOption('warning');
    await qualityTable.getByText('Warning 2', { exact: true }).waitFor();
    await quality.getByRole('combobox', { name: 'Filter by assessment source' }).selectOption('manual');
    await quality.getByText('No farmer records match these filters.').waitFor();
    await quality.getByRole('combobox', { name: 'Filter by water quality status' }).selectOption('all');
    await quality.getByRole('searchbox', { name: 'Search farmer or fishpen' }).fill(other.fishpenName);
    await qualityTable.getByText(other.fullName, { exact: true }).waitFor();
    assert.equal(await qualityTable.getByText(farmer.fullName, { exact: true }).count(), 0);
    await quality.getByRole('searchbox', { name: 'Search farmer or fishpen' }).clear();
    await quality.getByRole('combobox', { name: 'Filter by assessment source' }).selectOption('all');
    await save('desktop-dashboard');

    const dateFilter = quality.getByRole('combobox', { name: 'Filter by date' });
    const today = new Date(Date.parse(now) + 8 * 3_600_000).toISOString().slice(0, 10);
    const priorDay = new Date(Date.parse(now) + 8 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    const sampleRow = qualityTable.getByRole('row').filter({ hasText: farmer.fullName });
    await dateFilter.selectOption('today');
    await sampleRow.locator(`time[datetime="${today}T02:15:00Z"]`).waitFor();
    assert.deepEqual(dateRequests.at(-1), { from: today, to: today });
    await dateFilter.selectOption('yesterday');
    await sampleRow.locator(`time[datetime="${priorDay}T02:15:00Z"]`).waitFor();
    assert.deepEqual(dateRequests.at(-1), { from: priorDay, to: priorDay });
    await dateFilter.selectOption('date');
    await quality.getByLabel('Assessment date (PHT)').fill('2021-06-02');
    failDatedReport = true;
    await quality.getByRole('button', { name: 'Apply dates' }).click();
    await quality.getByRole('alert').getByText('Dated records temporarily unavailable.').waitFor();
    assert.equal(await qualityTable.isVisible(), false);
    failDatedReport = false;
    await quality.getByRole('button', { name: 'Try again' }).click();
    await sampleRow.locator('time[datetime="2021-06-02T02:15:00Z"]').waitFor();
    assert.deepEqual(await quality.locator('.admin-quality-totals dd').allTextContents(), ['1', '0', '0', '1']);
    await sampleRow.getByText('Measured values in range', { exact: true }).waitFor();
    await qualityTable.getByText('Not assessed in this period', { exact: true }).waitFor();
    await quality.getByRole('combobox', { name: 'Filter by water quality status' }).selectOption('safe');
    assert.equal(await qualityTable.getByText(other.fullName, { exact: true }).count(), 0);
    await quality.getByRole('combobox', { name: 'Filter by water quality status' }).selectOption('all');
    await dateFilter.selectOption('custom');
    await quality.getByLabel('From (PHT)', { exact: true }).fill('2021-06-03');
    assert.equal(await quality.getByRole('button', { name: 'Apply dates' }).isDisabled(), true);
    await quality.getByLabel('From (PHT)', { exact: true }).fill('2021-06-01');
    await quality.getByRole('button', { name: 'Apply dates' }).click();
    await sampleRow.locator('time[datetime="2021-06-01T02:15:00Z"]').waitFor();
    assert.deepEqual(dateRequests.at(-1), { from: '2021-06-01', to: '2021-06-02' });
    await dateFilter.selectOption('all');
    await qualityTable.getByText('Outdated', { exact: true }).waitFor();

    await open('Users');
    await page.getByRole('heading', { name: 'Users', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Farmer name', { exact: true }).isVisible(), false);
    await page.getByText('Create farmer account', { exact: true }).click();
    assert.ok(await page.getByLabel('Farmer name', { exact: true }).isVisible());
    await page.getByLabel('Farmer name', { exact: true }).fill('New sample farmer');
    await page.getByLabel('Mobile number', { exact: true }).fill('09122222222');
    await page.getByLabel('Assigned fishpen name').fill('New sample pen');
    const createOwner = page.getByRole('button', { name: 'Create owner and fishpen' });
    const reviewOwner = page.getByRole('dialog', { name: 'Create this farmer account?' });
    await createOwner.click();
    await reviewOwner.getByText('Farmer: New sample farmer', { exact: false }).waitFor();
    await reviewOwner.getByText('Mobile: ending in 2222', { exact: false }).waitFor();
    await reviewOwner.getByText('Fishpen: New sample pen', { exact: false }).waitFor();
    assert.doesNotMatch(await reviewOwner.innerText(), /09122222222|\+639122222222/);
    await reviewOwner.getByRole('button', { name: 'Cancel' }).click();
    await reviewOwner.waitFor({ state: 'hidden' });
    assert.ok(!writes.some(([, path]) => path === '/api/admin/owners'));
    assert.equal(await page.getByLabel('Mobile number', { exact: true }).inputValue(), '09122222222');
    await createOwner.click();
    await reviewOwner.getByRole('button', { name: 'Create account', exact: true }).click();
    await toast('Account creation not confirmed.', 'error').waitFor();
    assert.equal(await page.getByText('fixture-password', { exact: true }).count(), 0);
    assert.equal(await page.getByLabel('Farmer name', { exact: true }).inputValue(), 'New sample farmer');
    await createOwner.click();
    await reviewOwner.getByRole('button', { name: 'Create account', exact: true }).click();
    await toast('Farmer account and fishpen created.').waitFor();
    assert.equal(await page.locator('.swal2-toast').getByText(/fixture-password/).count(), 0);
    await page.getByText('fixture-password', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Copy Key', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Hide credentials' }).click();
    await page.evaluate(() => navigator.clipboard.writeText(''));
    assert.equal(writes.filter(([, path]) => path === '/api/admin/owners').length, 2);
    await page.getByText('Create farmer account', { exact: true }).click();
    await save('desktop-users');

    const farmerTable = page.getByRole('table', { name: 'Farmer accounts' });
    await page.getByRole('searchbox', { name: 'Search users' }).fill('Sample Farmer');
    assert.equal(await farmerTable.getByText('Other Farmer').count(), 0);
    await farmerTable.getByRole('button', { name: 'View', exact: true }).click();
    const farmerDetail = page.getByRole('dialog', { name: farmer.fullName });
    await farmerDetail.getByText(farmer.fishpenName).waitFor();
    assert.equal(await farmerDetail.getByRole('button', { name: 'Delete account' }).count(), 0);
    assert.ok(!reads.includes('/api/admin/logs'));
    await farmerDetail.getByText('Farmer records', { exact: true }).click();
    const manual = farmerDetail.getByRole('table', { name: 'Manual analyses' });
    await manual.getByText('Warning', { exact: true }).waitFor();
    await farmerDetail.getByText('Preliminary assessments. Status uses measured values only and does not confirm overall water safety.', { exact: true }).waitFor();
    assert.doesNotMatch(await manual.innerText(), /ammonia|nh3/i);
    assert.equal(await manual.getByText(other.fullName).count(), 0);
    if (process.env.PONDSENSE_ADMIN_RECORDS_ONLY === '1') {
      await go('/admin/dashboard');
      await monitoring.getByText('Online', { exact: true }).waitFor();
      assert.equal(await monitoring.getByRole('button', { name: 'View upload history' }).count(), 0);
      assert.ok(!reads.includes('/api/admin/telemetry'));
      assert.deepEqual(errors, []);
      console.log('Admin farmer records omit ammonia, support dates, and do not expose the dashboard upload history.');
      return;
    }
    const download = page.waitForEvent('download');
    await farmerDetail.getByRole('button', { name: 'Export CSV' }).click();
    const csv = fs.readFileSync(await (await download).path(), 'utf8');
    assert.match(csv, /Sample Farmer/);
    assert.doesNotMatch(csv, /Other Farmer/);
    await farmerDetail.getByLabel('Record type').selectOption({ label: 'Fishpen water SMS' });
    const sms = farmerDetail.getByRole('table', { name: 'Fishpen water SMS' });
    await sms.getByText('Provider accepted (delivery unconfirmed)').waitFor();
    assert.equal(await sms.getByText('Other Pen').count(), 0);
    await farmerDetail.getByRole('button', { name: 'Suspend account' }).click();
    const suspend = page.getByRole('dialog', { name: 'Suspend Sample Farmer?', exact: true });
    await suspend.getByRole('button', { name: 'Cancel', exact: true }).click();
    await suspend.waitFor({ state: 'hidden' });
    assert.equal(writes.filter(([, path]) => path.endsWith('/status')).length, 0);
    await farmerDetail.getByRole('button', { name: 'Suspend account' }).click();
    await suspend.getByRole('button', { name: 'Suspend account', exact: true }).click();
    await toast('Farmer account suspended.').waitFor();
    await farmerDetail.getByRole('button', { name: 'Reactivate account' }).waitFor();
    await farmerDetail.getByRole('button', { name: 'Delete account' }).click();
    const confirmDelete = page.getByRole('dialog', { name: 'Delete farmer account' });
    assert.ok(await confirmDelete.getByRole('button', { name: 'Delete permanently' }).isDisabled());
    await confirmDelete.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(writes.filter(([method]) => method === 'DELETE').length, 0);
    await farmerDetail.getByRole('button', { name: 'Delete account' }).click();
    await confirmDelete.getByLabel('Type DELETE to confirm').fill('DELETE');
    await confirmDelete.getByRole('button', { name: 'Delete permanently' }).click();
    await confirmDelete.getByRole('alert').filter({ hasText: 'Unassign the ESP32 in Monitoring Device' }).waitFor();
    await toast('Account deletion not confirmed.', 'error').waitFor();
    await confirmDelete.getByRole('button', { name: 'Cancel' }).click();
    await farmerDetail.getByRole('button', { name: 'Reactivate account' }).click();
    await page.getByRole('dialog', { name: 'Reactivate Sample Farmer?', exact: true }).getByRole('button', { name: 'Reactivate account' }).click();
    await toast('Farmer account reactivated.').waitFor();
    await farmerDetail.getByRole('button', { name: 'Suspend account' }).waitFor();
    await farmerDetail.getByRole('button', { name: 'Reset password' }).click();
    await page.getByRole('dialog', { name: 'Reset the password for Sample Farmer?', exact: true }).getByRole('button', { name: 'Reset password' }).click();
    await page.getByRole('dialog', { name: 'Temporary password' }).getByText('fixture-reset').waitFor();
    await toast('Farmer password reset.').waitFor();
    assert.equal(await page.locator('.swal2-toast').getByText(/fixture-reset/).count(), 0);
    await page.getByRole('button', { name: 'Hide password' }).click();
    assert.equal(writes.filter(([, path]) => path.endsWith('/device-key')).length, 0);
    await page.getByRole('searchbox', { name: 'Search users' }).fill(unused.fullName);
    await farmerTable.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('dialog', { name: unused.fullName }).getByRole('button', { name: 'Delete account' }).click();
    await confirmDelete.getByText(/water readings, harvest records, and SMS history/).waitFor();
    await confirmDelete.getByLabel('Type DELETE to confirm').fill('DELETE');
    await confirmDelete.getByRole('button', { name: 'Delete permanently' }).click();
    await page.locator('.swal2-toast').getByText('Farmer account deleted.').waitFor();
    await page.getByText('No farmer accounts match.').waitFor();

    await open('Dashboard');
    await monitoring.getByText('Online', { exact: true }).waitFor();
    const advanced = monitoring.getByText('Advanced Device Settings', { exact: true });
    assert.equal(await monitoring.getByText(monitor.chipId, { exact: true }).isVisible(), false);
    assert.equal(await monitoring.getByRole('button', { name: 'Register Hardware' }).count(), 0);
    assert.equal(await monitoring.getByRole('button', { name: 'Replace Key' }).count(), 0);
    await save('desktop-monitoring-device');
    assert.equal(await monitoring.getByRole('button', { name: 'View upload history' }).count(), 0);
    assert.ok(!reads.includes('/api/admin/telemetry'));

    const changeAssignment = monitoring.getByRole('button', { name: 'Change Assignment', exact: true });
    const assignment = page.getByRole('dialog', { name: 'Change Assignment', exact: true });
    await changeAssignment.click();
    await assignment.getByText(/Previous readings and alerts stay with this fishpen/).waitFor();
    const targets = assignment.getByLabel('Farmer and fishpen');
    await targets.selectOption('10');
    assert.equal(await targets.getByRole('option', { name: /Sample Farmer/ }).count(), 0);
    const transfer = assignment.getByRole('button', { name: 'Transfer device' });
    assert.equal(await transfer.isEnabled(), false);
    await assignment.getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    assert.ok(!writes.some(([, path]) => path.endsWith('/hardware/1/assign')));
    await changeAssignment.click();
    await targets.selectOption('10');
    await assignment.getByRole('checkbox').check();
    await transfer.click();
    const reviewTransfer = page.getByRole('dialog', { name: 'Transfer Shared ESP32?', exact: true });
    await reviewTransfer.getByText(`From: ${farmer.fullName} / ${farmer.fishpenName}`, { exact: false }).waitFor();
    await reviewTransfer.getByText(`To: ${other.fullName} / ${other.fishpenName}`, { exact: false }).waitFor();
    await reviewTransfer.getByText('Previous readings and alerts stay with the previous fishpen.', { exact: false }).waitFor();
    await page.keyboard.press('Escape');
    await reviewTransfer.waitFor({ state: 'hidden' });
    assert.ok(!writes.some(([, path]) => path.endsWith('/hardware/1/assign')));
    assert.equal(await targets.inputValue(), '10');
    assert.equal(await assignment.getByRole('checkbox').isChecked(), true);
    await transfer.click();
    await reviewTransfer.getByRole('button', { name: 'Confirm transfer', exact: true }).click();
    await monitoring.getByText('Other Pen', { exact: true }).waitFor();
    await monitoring.getByText('None for current assignment', { exact: true }).waitFor();
    assert.deepEqual(writes.find(([, path]) => path.endsWith('/hardware/1/assign'))?.[2], { ownerId: 3, fishpenId: 10, confirmedMoved: true, previousAssignmentId: sampleAssignment });
    assert.ok(!writes.some(([, path]) => path.endsWith('/hardware/1/unassign')));

    await advanced.click();
    await monitoring.getByText(monitor.chipId, { exact: true }).waitFor();
    await monitoring.getByRole('button', { name: 'Register Hardware' }).click();
    const register = page.getByRole('dialog', { name: 'Register Hardware' });
    await register.getByLabel('Hardware name').fill('Fixture spare');
    await register.getByLabel('ESP32 Hardware ID').fill('001122AABBEE');
    await register.getByRole('button', { name: 'Register', exact: true }).click();
    const keyDialog = page.getByRole('dialog', { name: 'One-time hardware key' });
    await keyDialog.getByRole('status').getByText('Hardware registered.', { exact: true }).waitFor();
    assert.equal(await keyDialog.getByText('fixture-device-key', { exact: true }).count(), 0);
    await keyDialog.getByRole('button', { name: 'Copy Key' }).click();
    await keyDialog.getByText(/Key copied/).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'fixture-device-key');
    await page.keyboard.press('Escape');
    await page.evaluate(() => navigator.clipboard.writeText(''));

    const picker = monitoring.getByLabel('Registered device');
    await monitoring.getByText('2 devices', { exact: true }).waitFor();
    await picker.selectOption('1');
    await monitoring.getByRole('button', { name: 'Unassign Hardware' }).click();
    const unassign = page.getByRole('dialog', { name: 'Unassign Shared ESP32?', exact: true });
    await unassign.getByText(/Assigned to Other Farmer/).waitFor();
    await unassign.getByRole('button', { name: 'Unassign hardware', exact: true }).click();
    await monitoring.getByRole('status').getByText('Hardware unassigned.', { exact: true }).waitFor();
    await monitoring.getByRole('button', { name: 'Assign Device', exact: true }).click();
    assert.deepEqual(writes.find(([, path]) => path.endsWith('/hardware/1/unassign'))?.[2], { assignmentId: otherAssignment });
    const firstAssignment = page.getByRole('dialog', { name: 'Assign Device' });
    await firstAssignment.getByLabel('Farmer and fishpen').selectOption('10');
    await firstAssignment.getByRole('checkbox').check();
    await firstAssignment.getByRole('button', { name: 'Activate assignment' }).click();
    const reviewActivation = page.getByRole('dialog', { name: 'Assign Shared ESP32?', exact: true });
    await reviewActivation.getByText('From: Unassigned', { exact: false }).waitFor();
    await reviewActivation.getByRole('button', { name: 'Confirm assignment', exact: true }).click();
    await monitoring.getByText('Other Pen', { exact: true }).waitFor();
    assert.deepEqual(writes.filter(([, path]) => path.endsWith('/hardware/1/assign')).at(-1)?.[2], { ownerId: 3, fishpenId: 10, confirmedMoved: true });
    assert.ok(!writes.some(([, path]) => path.endsWith('/hardware/1/key')));
    await monitoring.getByRole('button', { name: 'Replace Key' }).click();
    const replace = page.getByRole('dialog', { name: 'Replace the key for Shared ESP32?', exact: true });
    await replace.getByText(/Assigned to Other Farmer/).waitFor();
    await replace.getByRole('button', { name: 'Replace key', exact: true }).click();
    await keyDialog.getByRole('status').getByText('Hardware key replaced.', { exact: true }).waitFor();
    await keyDialog.getByRole('button', { name: 'Copy Key' }).waitFor();
    await page.keyboard.press('Escape');

    await open('Fish Ranges');
    await page.getByRole('heading', { name: 'Fish Suitability Ranges' }).waitFor();
    await page.getByRole('heading', { name: 'Tilapia' }).waitFor();
    const species = page.getByLabel('Fish species', { exact: true });
    assert.deepEqual(await species.locator('option').allTextContents(), ['Tilapia', 'Mamali', 'Bangus']);
    assert.equal(await page.getByLabel('Maximum ammonia (mg/L)', { exact: true }).isVisible(), false);
    await species.selectOption('mamali');
    await page.getByText('No configured ranges for this species.').waitFor();
    await page.getByText('Validation pending', { exact: true }).waitFor();
    await species.selectOption('bangus');
    await page.getByRole('heading', { name: 'Bangus (Milkfish)' }).waitFor();
    await species.selectOption('tilapia');
    await save('desktop-thresholds');
    assert.equal(await page.getByText('Advanced', { exact: true }).count(), 0);
    assert.equal(await page.getByLabel('Maximum ammonia (mg/L)', { exact: true }).count(), 0);
    const phRange = page.locator('.admin-range-grid > div').filter({ hasText: /^pH/ });
    await phRange.getByText('Min: 6.5', { exact: true }).waitFor();
    await phRange.getByText('Max: 8.5', { exact: true }).waitFor();
    assert.equal(await page.locator('.admin-main input, .admin-main [contenteditable]').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Save Thresholds' }).count(), 0);
    assert.ok(!writes.some(([, path]) => path.endsWith('/thresholds/5')));
    assert.equal(await page.getByText(/Turbidity alert proposal|Voltage-to-NTU calculator|Not a DENR or LLDA standard/).count(), 0);
    assert.ok(!reads.includes('/api/admin/turbidity-alert-rule'));
    assert.equal(tilapia.optimal_turb_max, 100);

    assert.ok(!reads.includes('/api/admin/security/devices'));
    assert.equal(await page.locator('.admin-topbar').getByRole('button').count(), 0);
    assert.equal(await page.getByRole('button', { name: /Login security|Passkey settings/ }).count(), 0);
    assert.equal(await page.locator('a[href="/admin/passkeys"]').count(), 0);
    await go('/admin/passkeys');
    const security = page.locator('.admin-main');
    await security.getByRole('heading', { name: 'Passkeys', exact: true }).waitFor();
    await security.getByText(/Admin laptop/).waitFor();
    assert.equal(await security.getByLabel('Enrollment request').isVisible(), false);
    await security.getByText('Approve a new login device', { exact: true }).click();
    await security.getByLabel('Enrollment request').fill('fixture-enrollment-request');
    await security.getByRole('button', { name: 'Approve device enrollment' }).click();
    const approval = page.getByRole('dialog', { name: 'Authorize this device-bound passkey?' });
    await approval.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.ok(!writes.some(([, path]) => path.endsWith('/security/enroll/approve')));
    await security.getByRole('button', { name: 'Approve device enrollment' }).click();
    await approval.getByRole('button', { name: 'Approve enrollment', exact: true }).click();
    await toast('Passkey enrollment approved.').waitFor();
    assert.ok(writes.some(([method, path, body]) => method === 'POST' && path.endsWith('/security/enroll/approve') && body.policy === 'device-bound'));
    await security.getByText('Recover access', { exact: true }).click();
    await security.getByText(/system operator/).waitFor();

    for (const retired of ['/admin/logs', '/admin/settings', '/admin/devices']) {
      await go(retired);
      await page.waitForURL('**/admin/dashboard');
      await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    }
    assert.deepEqual(writes.filter(([method]) => method === 'DELETE'), [
      ['DELETE', '/api/admin/owners/2', { confirm: 'DELETE' }], ['DELETE', '/api/admin/owners/4', { confirm: 'DELETE' }]
    ]);
    const pages = { Dashboard: 'dashboard', Users: 'users', 'Fish Ranges': 'thresholds' };
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [target, slug] of Object.entries(pages)) {
        await open(target);
        await page.getByRole('heading', { name: target === 'Fish Ranges' ? 'Fish Suitability Ranges' : target, level: 1 }).waitFor();
        if (target === 'Dashboard') await noDashboardShortcuts();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), target + ' clips at ' + width);
        if (width === 390) {
          if (target === 'Users') {
            await page.getByRole('table', { name: 'Farmer accounts' }).waitFor();
            await page.getByText('Create farmer account', { exact: true }).click();
            await page.getByLabel('Farmer name', { exact: true }).waitFor();
          }
          if (target === 'Fish Ranges') await page.getByRole('heading', { name: 'Tilapia' }).waitFor();
          if (target === 'Dashboard') {
            await monitoring.getByText('Offline', { exact: true }).waitFor();
            const mobileLayout = await deviceLayout();
            assert.equal(mobileLayout.factRows, 2);
            assert.equal(mobileLayout.actionRows, 1);
            assert.ok(mobileLayout.settingsTop > mobileLayout.actionsBottom);
            const report = quality.getByRole('list', { name: 'Farmer water quality records' });
            const row = report.getByRole('listitem').filter({ has: page.getByRole('heading', { name: other.fishpenName, exact: true }) });
            await row.getByText('Critical', { exact: true }).waitFor();
            await row.locator('time').waitFor();
            assert.equal(await row.getByText('Manual (preliminary)').isVisible(), false);
            await row.getByText('Assessment details').click();
            await row.getByText('Manual (preliminary)').waitFor();
            await row.getByText('Critical 1').waitFor();
            assert.equal(await qualityTable.isVisible(), false);
          }
          await save('mobile-' + slug);
        }
      }
      if (width === 320 || width === 390) {
        await go('/admin/passkeys');
        await security.getByText('Authorized login devices', { exact: true }).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Passkeys clips at ' + width);
        await save('mobile-passkeys-' + width);
      }
    }
    await page.getByRole('button', { name: 'Logout' }).click();
    await page.getByRole('heading', { name: 'Admin Login' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Passed Admin pages at five widths, the dashboard device card, atomic transfer, key copying/replacement, scoped records, and account actions. Fixture API only.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

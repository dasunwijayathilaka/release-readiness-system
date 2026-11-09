/**
 * Interactive browser E2E against the production build (port 3010).
 *
 * Lifecycle exercised through the real UI, end to end:
 *   manager plans a release -> starts readiness -> assigns checklist work ->
 *   engineer ticks it off and raises a blocker -> production deploy is refused
 *   with the exact gate reasons -> staging deploy records -> owner sign-off is
 *   refused (self-approval) -> second manager signs twice + resolves the
 *   blocker -> admin signs the last area -> ship is refused until a succeeded
 *   production cut exists -> production deploy -> ship -> release is frozen ->
 *   filters/trail verified -> engineer is route-guarded off /users -> admin
 *   creates an account, deactivates it, the account is refused at login ->
 *   cleanup restores the exact baseline counts.
 *
 * Every artefact carries a unique marker, and cleanup deletes only marker rows,
 * so a re-run never collides with (or destroys) the seeded dataset.
 *
 * Usage: node scripts/e2e-ui.mjs <baseURL>
 */
import { chromium } from 'playwright';

const baseURL = process.argv[2];
if (!baseURL) {
  console.error('Usage: node scripts/e2e-ui.mjs <baseURL>');
  process.exit(2);
}

const PASS = process.env.E2E_PASSWORD ?? 'LocalDemo!2026';
const NEW_PASS = 'E2EPassword!23';
const marker = `E2E${String(Date.now()).slice(-9)}`;
const releaseName = `${marker} Payments 2.5`;
const releaseVersion = `e2e-${marker.toLowerCase()}`;
const checklistTitle = `${marker} rollback rehearsal`;
const blockerTitle = `${marker} settlement webhook flake`;
const newUserEmail = `${marker.toLowerCase()}@e2e.local`;

const report = { checks: [], consoleErrors: [], pageErrors: [], failedRequests: [], marker };
const failures = [];
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
    report.consoleErrors.push(m.text().slice(0, 200));
  }
});
page.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 200)));
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().includes('/api/auth/me')) {
    report.failedRequests.push(`${r.status()} ${r.url().replace(baseURL, '')}`);
  }
});

async function login(email, pass = PASS) {
  // The SPA redirects an active session away from /login, so sign out first.
  if (await page.locator('.topbar button:has-text("Sign out")').count()) {
    try {
      await logout();
    } catch {
      /* fall through — the login form will tell us if the session persists */
    }
  }
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', email);
  await page.fill('#password', pass);
  await page.click('button[type="submit"]');
  try {
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  } catch {
    const banner = await page.locator('.alert-error').first().textContent().catch(() => '');
    throw new Error(`login as ${email} did not navigate: ${(banner ?? '').trim() || 'no error banner shown'}`);
  }
}
async function logout() {
  await page.click('button:has-text("Sign out")');
  await page.waitForURL(/\/login/, { timeout: 15000 });
}
/** Waits for a locator to appear; returns whether it did. */
async function eventually(locator, timeout = 10000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}
const shot = (name) => page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: true });
/** Reads a JSON API route inside the page (shares the session cookie). */
const apiGet = (path) =>
  page.evaluate(async (p) => {
    const res = await fetch(p, {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      credentials: 'same-origin'
    });
    if (!res.ok) throw new Error(`${res.status} ${p}`);
    return res.json();
  }, path);

const daysAhead = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

let releaseId = null;
let baseline = null;

try {
  /* ---------------- 0. baseline snapshot (manager) ----------------------- */
  await login('maya@release.local');
  const baseReleases = await apiGet('/api/releases?pageSize=1');
  const baseBlockers = await apiGet('/api/blockers?pageSize=1');
  const baseDeploys = await apiGet('/api/deployments?pageSize=1');
  const baseUsers = await apiGet('/api/auth/users');
  baseline = {
    releases: baseReleases.meta.total,
    blockers: baseBlockers.meta.total,
    deployments: baseDeploys.meta.total,
    users: baseUsers.data.length
  };
  check('baseline snapshot captured', baseline.releases >= 5 && baseline.users >= 5, JSON.stringify(baseline));

  /* ---------------- 1. manager: dashboard -------------------------------- */
  check('manager lands on the readiness overview', (await page.textContent('h1')).includes('Release readiness'));
  check('dashboard shows the at-risk panel', await eventually(page.locator('#at-risk-list, #at-risk-empty')));
  check('dashboard shows recent activity', await eventually(page.locator('#recent-events li').first()));
  check('dashboard exposes the open-items stat', (await page.textContent('.stat-grid')).includes('My open items'));
  await shot('manager-dashboard');

  /* ---------------- 2. releases list: search + filters ------------------- */
  await page.goto(`${baseURL}/releases?q=${marker}`, { waitUntil: 'networkidle' });
  check('marker search starts empty', await eventually(page.locator('.empty-state')));
  await page.goto(`${baseURL}/releases?status=draft`, { waitUntil: 'networkidle' });
  check('deep-linked status filter applies on load', (await page.inputValue('#filter-status')) === 'draft');
  check('draft filter lists the seeded mobile draft', await eventually(page.locator('tbody tr', { hasText: 'Mobile App 5.1' })));
  await shot('releases-list');

  /* ---------------- 3. manager: plan the release ------------------------- */
  await page.goto(`${baseURL}/releases`, { waitUntil: 'networkidle' });
  await page.click('#btn-new-release');
  await page.waitForSelector('.modal #form-release', { timeout: 10000 });
  await page.fill('.modal #name', releaseName);
  await page.fill('.modal #version', releaseVersion);
  await page.fill('.modal #description', 'Release created by the end-to-end runner to prove the readiness gates.');
  await page.fill('.modal #targetDate', daysAhead(5));
  await page.click('.modal #btn-save-release');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('release created and listed', await eventually(page.locator('tbody tr', { hasText: marker })));
  await page.locator('tbody tr', { hasText: marker }).locator('a').first().click();
  await page.waitForSelector('#readiness-card', { timeout: 10000 });
  releaseId = page.url().replace(`${baseURL}/releases/`, '');
  check('detail opens with a readiness card', true, releaseId);
  check('fresh release is not shippable', (await page.textContent('#readiness-card')).includes('not shippable'));
  check('sign-off gap is spelled out', await eventually(page.locator('#readiness-reasons li', { hasText: 'missing sign-off' })));
  await shot('release-detail-fresh');

  /* ---------------- 4. start readiness + assign work --------------------- */
  await page.click('#btn-start');
  // Wait for the *state* to move, not for a banner that may already be showing.
  await page.waitForSelector('.page-header .badge:has-text("in progress")', { timeout: 15000 });
  check('status flips to in progress', ((await page.textContent('.page-header .badge')) ?? '').includes('in progress'));
  check('in-progress offers ship, back and cancel', (await page.locator('#btn-ship').count()) === 1 &&
    (await page.locator('#btn-back-draft').count()) === 1 &&
    (await page.locator('#btn-cancel-release').count()) === 1);

  await page.click('#btn-add-item');
  await page.waitForSelector('.modal #form-item', { timeout: 10000 });
  await page.fill('.modal #title', checklistTitle);
  await page.selectOption('.modal #category', 'infra');
  const directory = await apiGet('/api/auth/users');
  const rileyAccount = directory.data.find((u) => u.email === 'riley@release.local');
  check('manager can read the directory for assignees', !!rileyAccount);
  await page.selectOption('.modal #assigneeId', rileyAccount.id);
  await page.click('.modal #btn-save-item');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('assigned checklist item appears', await eventually(page.locator('#checklist li', { hasText: checklistTitle })));

  /* ---------------- 5. engineer: tick work + raise blocker ---------------- */
  await logout();
  await login('riley@release.local');
  await page.goto(`${baseURL}/releases/${releaseId}`, { waitUntil: 'networkidle' });
  const box = page.locator('#checklist li', { hasText: checklistTitle }).locator('input[type="checkbox"]');
  check('engineer sees the assigned item unchecked', (await box.isChecked()) === false);
  await box.click();
  check('item flips to done with attribution', await eventually(
    page.locator('#checklist li.done', { hasText: 'done by Riley Engineer' })
  ));
  await shot('engineer-checklist-done');

  await page.click('#btn-report-blocker');
  await page.waitForSelector('.modal #form-blocker', { timeout: 10000 });
  await page.fill('.modal #title', blockerTitle);
  await page.selectOption('.modal #severity', 'high');
  await page.click('.modal #btn-save-blocker');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('engineer blocker lands on the release', await eventually(page.locator('#blocker-list li', { hasText: blockerTitle })));

  /* ---------------- 6. manager: production gate refuses ------------------- */
  await logout();
  await login('maya@release.local');
  await page.goto(`${baseURL}/releases/${releaseId}`, { waitUntil: 'networkidle' });
  await page.click('#btn-record-deploy');
  await page.waitForSelector('.modal #form-deploy', { timeout: 10000 });
  await page.selectOption('.modal #deploy-environment', 'production');
  await page.click('.modal #btn-save-deploy');
  const gateBanner = page.locator('.modal .alert-error');
  check('production deploy refused with the gate banner', await eventually(gateBanner));
  const gateText = (await gateBanner.textContent()) ?? '';
  check('banner names the open blocker', gateText.includes('open blocker'), gateText.slice(0, 160));
  check('banner names the missing sign-off', gateText.includes('missing sign-off'));
  await shot('production-gate-refused');
  await page.click('.modal button:has-text("Cancel")');
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {});

  // Staging has no gates.
  await page.click('#btn-record-deploy');
  await page.waitForSelector('.modal #form-deploy', { timeout: 10000 });
  await page.selectOption('.modal #deploy-environment', 'staging');
  await page.fill('.modal #commitSha', marker.toLowerCase().slice(0, 10));
  await page.click('.modal #btn-save-deploy');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('staging deployment records', await eventually(page.locator('#deploy-list tr', { hasText: 'staging' })));

  /* ---------------- 7. owner self-approval refused ------------------------ */
  await page.locator('#approval-list li', { hasText: 'qa' }).locator('button').first().click();
  await page.waitForSelector('.modal #form-approval', { timeout: 10000 });
  await page.fill('.modal #comment', 'Signed by the owner, which should be refused.');
  await page.click('.modal #btn-save-approval');
  check('owner cannot approve their own release', await eventually(page.locator('.modal .alert-error')));
  const selfText = (await page.locator('.modal .alert-error').textContent()) ?? '';
  check('refusal message says why', selfText.includes('your own release'), selfText.slice(0, 140));
  await shot('self-approval-refused');
  await page.click('.modal button:has-text("Cancel")');

  /* ---------------- 8. second manager: two sign-offs + resolve ------------ */
  await logout();
  await login('noah@release.local');
  await page.goto(`${baseURL}/releases/${releaseId}`, { waitUntil: 'networkidle' });
  for (const area of ['qa', 'security']) {
    await page.click(`#btn-approve-${area}`);
    await page.waitForSelector('.modal #form-approval', { timeout: 10000 });
    await page.fill('.modal #comment', `${marker}: reviewed and ${area} approved.`);
    await page.click('.modal #btn-save-approval');
    await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  }
  // Content-driven: the second sign-off's comment row must be rendered.
  check('two areas show as approved', await eventually(page.locator('#approval-list .cell-sub').nth(1)));
  check('ops area still awaits sign-off', await eventually(page.locator('#approval-list li', { hasText: 'awaiting sign-off' })));

  await page.goto(`${baseURL}/blockers?status=open`, { waitUntil: 'networkidle' });
  const blockerRow = page.locator('tbody tr', { hasText: blockerTitle }).first();
  check('blocker board lists the open blocker', await eventually(blockerRow));
  check('deep-linked blocker filter applies', (await page.inputValue('#filter-status')) === 'open');
  await blockerRow.locator('button', { hasText: 'Resolve' }).click();
  await page.waitForSelector('.modal #form-resolve', { timeout: 10000 });
  await page.fill('.modal #resolution', `${marker}: quarantined the flaky webhook test and filed a follow-up.`);
  await page.click('.modal #btn-save-resolution');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('resolved blocker leaves the open filter', !(await eventually(page.locator('tbody tr', { hasText: blockerTitle }), 4000)));
  await shot('blockers-resolved');
  await page.goto(`${baseURL}/blockers?status=resolved`, { waitUntil: 'networkidle' });
  check('resolved filter shows it again with its resolution',
    await eventually(page.locator('tbody tr', { hasText: blockerTitle })));

  /* ---------------- 9. admin: final sign-off ------------------------------ */
  await logout();
  await login('admin@release.local');
  await page.goto(`${baseURL}/releases/${releaseId}`, { waitUntil: 'networkidle' });
  await page.click('#btn-approve-ops');
  await page.waitForSelector('.modal #form-approval', { timeout: 10000 });
  await page.fill('.modal #comment', `${marker}: operations sign-off for the ship.`);
  await page.click('.modal #btn-save-approval');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('all three areas signed off', await eventually(page.locator('#approval-list li:not(:has-text("awaiting sign-off"))', { hasText: 'approved by' }).nth(2)));

  /* ---------------- 10. ship refused until the production cut ------------- */
  await logout();
  await login('maya@release.local');
  await page.goto(`${baseURL}/releases/${releaseId}`, { waitUntil: 'networkidle' });
  const cardText = await page.textContent('#readiness-card');
  check('only the production gate is still red',
    (await page.locator('#readiness-reasons li').count()) === 0 && (cardText ?? '').includes('not deployed yet'),
    (cardText ?? '').replace(/\s+/g, ' ').slice(0, 160));
  await page.click('#btn-ship');
  check('ship refused without a succeeded production cut', await eventually(page.locator('.alert-error')));
  const shipText = (await page.locator('.alert-error').first().textContent()) ?? '';
  check('refusal names the missing production deploy',
    shipText.includes('no succeeded production deployment'), shipText.slice(0, 160));
  await shot('ship-refused');

  await page.click('#btn-record-deploy');
  await page.waitForSelector('.modal #form-deploy', { timeout: 10000 });
  await page.selectOption('.modal #deploy-environment', 'production');
  await page.fill('.modal #commitSha', `f${marker.toLowerCase().slice(0, 9)}`);
  await page.click('.modal #btn-save-deploy');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  check('production deployment records once gates are green',
    await eventually(page.locator('#deploy-list tr', { hasText: 'production' })));

  /* ---------------- 11. ship + frozen state + trail ----------------------- */
  await page.click('#btn-ship');
  // Wait for the *state*, not a banner — earlier successes may still be showing.
  await page.waitForSelector('.page-header .badge:has-text("released")', { timeout: 15000 });
  check('release reaches released', ((await page.textContent('.page-header .badge')) ?? '').includes('released'));
  check('readiness reports shippable', (await page.textContent('#readiness-card')).includes('shippable'));
  check('frozen: no add-item button', (await page.locator('#btn-add-item').count()) === 0);
  check('frozen: no report-blocker button', (await page.locator('#btn-report-blocker').count()) === 0);
  check('frozen: no record-deployment button', (await page.locator('#btn-record-deploy').count()) === 0);
  check('frozen: no transition buttons', (await page.locator('#btn-ship, #btn-start, #btn-cancel-release').count()) === 0);
  const trail = await page.textContent('#event-trail');
  check('trail lists the ship transition', (trail ?? '').includes('Status in_progress → released'));
  check('trail lists the production deployment', (trail ?? '').includes('Deployed to production (succeeded)'));
  check('trail lists the sign-offs', (trail ?? '').includes('Signed off: ops'));
  await shot('release-shipped');

  /* ---------------- 12. filters agree with the new state ------------------ */
  await page.goto(`${baseURL}/releases?status=released&q=${marker}`, { waitUntil: 'networkidle' });
  check('released filter keeps the marker release', await eventually(page.locator('tbody tr', { hasText: marker })));
  await page.goto(`${baseURL}/releases?status=draft&q=${marker}`, { waitUntil: 'networkidle' });
  check('draft filter excludes it', !(await eventually(page.locator('tbody tr', { hasText: marker }), 4000)));
  await page.goto(`${baseURL}/deployments?environment=production&status=succeeded`, { waitUntil: 'networkidle' });
  check('deployment board shows the production cut', await eventually(page.locator('tbody tr', { hasText: releaseName })));
  await shot('deployments-filtered');

  /* ---------------- 13. role guard: engineer off /users ------------------- */
  await logout();
  await login('riley@release.local');
  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  check('engineer is routed away from /users', new URL(page.url()).pathname === '/');
  await page.goto(`${baseURL}/releases`, { waitUntil: 'networkidle' });
  check('engineer never sees New release', (await page.locator('#btn-new-release').count()) === 0);
  check('engineer sees the seeded releases', await eventually(page.locator('tbody tr', { hasText: 'Auth Service 3.0' })));

  /* ---------------- 14. admin: user lifecycle ----------------------------- */
  await logout();
  await login('admin@release.local');
  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  await page.click('#btn-new-user');
  await page.waitForSelector('.modal #form-user', { timeout: 10000 });
  await page.fill('.modal #displayName', `${marker} Person`);
  await page.fill('.modal #email', newUserEmail);
  await page.fill('.modal #password', NEW_PASS);
  await page.click('.modal #btn-save-user');
  await page.waitForSelector('tbody tr', { timeout: 10000 });
  const createdRow = page.locator('tbody tr', { hasText: newUserEmail });
  check('created user appears in the directory', await eventually(createdRow));
  await createdRow.locator('button', { hasText: 'Edit' }).click();
  await page.waitForSelector('.modal #form-edit-user', { timeout: 10000 });
  await page.uncheck('.modal input[name="isActive"]');
  await page.click('.modal #btn-save-user-edit');
  await page.waitForSelector('tbody tr:has-text("' + newUserEmail + '") .badge:has-text("disabled")', { timeout: 10000 });
  check('deactivation flips the row badge to disabled', true);
  await shot('admin-users');

  await logout();
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', newUserEmail);
  await page.fill('#password', NEW_PASS);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.alert-error', { timeout: 10000 });
  check('deactivated account is refused at login',
    ((await page.textContent('.alert-error')) ?? '').includes('deactivated'));
  await shot('login-refused');
} catch (err) {
  failures.push(`execution aborted: ${err.message}`);
  console.log(`FAIL | execution aborted | ${err.message}`);
  await page.screenshot({ path: 'docs/screenshots/aborted.png', fullPage: true }).catch(() => {});
}

/* ---------------- cleanup: restore the exact baseline -------------------- */
try {
  // Admin: remove the E2E account.
  await login('admin@release.local');
  const users = await apiGet('/api/auth/users');
  const created = users.data.find((u) => u.email === newUserEmail);
  if (created) {
    const status = await page.evaluate(
      async (id) => {
        const res = await fetch(`/api/auth/users/${id}`, {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'same-origin'
        });
        return res.status;
      },
      created.id
    );
    check('cleanup deletes the E2E account', status === 200, `status ${status}`);
    const after = await apiGet('/api/auth/users');
    check('directory is back to baseline size', after.data.length === baseline.users,
      `${after.data.length} vs ${baseline.users}`);
  } else {
    check('cleanup deletes the E2E account', false, 'created user not found');
  }
  await logout();

  // Manager: remove the marker release (cascades checklist/blockers/deploys/trail).
  await login('maya@release.local');
  const releases = await apiGet(`/api/releases?q=${releaseVersion}&pageSize=10`);
  const mine = releases.data.find((r) => r.version === releaseVersion);
  if (mine) {
    const status = await page.evaluate(
      async (id) => {
        const res = await fetch(`/api/releases/${id}`, {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'same-origin'
        });
        return res.status;
      },
      mine.id
    );
    check('cleanup deletes the marker release', status === 200, `status ${status}`);
  } else {
    check('cleanup deletes the marker release', false, 'marker release not found');
  }

  const afterReleases = await apiGet('/api/releases?pageSize=1');
  const afterBlockers = await apiGet('/api/blockers?pageSize=1');
  const afterDeploys = await apiGet('/api/deployments?pageSize=1');
  check('releases back to baseline', afterReleases.meta.total === baseline.releases,
    `${afterReleases.meta.total} vs ${baseline.releases}`);
  check('blockers back to baseline', afterBlockers.meta.total === baseline.blockers,
    `${afterBlockers.meta.total} vs ${baseline.blockers}`);
  check('deployments back to baseline', afterDeploys.meta.total === baseline.deployments,
    `${afterDeploys.meta.total} vs ${baseline.deployments}`);

  // The seeded dataset is untouched.
  const seeds = await apiGet('/api/releases?q=Auth%20Service%203.0');
  check('seeded releases survive the run', seeds.data.some((r) => r.version === 'v3.0.0'));
  await logout();

  /* ---------------- 15. mobile drawer + overflow -------------------------- */
  await login('maya@release.local');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseURL}/releases`, { waitUntil: 'networkidle' });
  await page.click('.menu-toggle');
  const drawer = page.locator('.sidebar.open');
  check('mobile drawer opens', await eventually(drawer));
  // The drawer slides in over 0.2s — screenshot only once it has settled
  // on-screen, otherwise the labels are captured clipped mid-transition.
  const drawerSettled = await page
    .waitForFunction(
      () => {
        const el = document.querySelector('.sidebar.open');
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.x >= -1 && rect.width >= 150;
      },
      null,
      { timeout: 5000 }
    )
    .then(() => true)
    .catch(() => false);
  const boxDrawer = await drawer.boundingBox();
  check('drawer settles on-screen at full width',
    drawerSettled && !!boxDrawer && boxDrawer.x >= -1 && boxDrawer.width >= 150,
    boxDrawer ? `x=${Math.round(boxDrawer.x)} w=${Math.round(boxDrawer.width)}px` : 'no box');
  await page.screenshot({ path: 'docs/screenshots/mobile-nav.png', fullPage: true });
  const overflowReleases = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  check('no horizontal overflow on the releases page (mobile)', overflowReleases <= 1, `${overflowReleases}px`);
  await page.goto(`${baseURL}/`, { waitUntil: 'networkidle' });
  const overflowDash = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  check('no horizontal overflow on the dashboard (mobile)', overflowDash <= 1, `${overflowDash}px`);
} catch (err) {
  failures.push(`cleanup aborted: ${err.message}`);
  console.log(`FAIL | cleanup aborted | ${err.message}`);
} finally {
  await browser.close();
}

/* ---------------- final: unexpected HTTP failures ------------------------ */
const expectedPrefixes = [
  '409 /api/releases/', // gate refusals: production before gates, ship before the cut
  '403 /api/releases/', // self-approval refusal
  '403 /api/auth/login' // deactivated account refusal
];
const unexpected = report.failedRequests.filter(
  (r) => !expectedPrefixes.some((prefix) => r.startsWith(prefix))
);
check('only the asserted negative probes hit HTTP errors', unexpected.length === 0, unexpected.join(' | '));

console.log('\n--- report ---');
console.log(JSON.stringify({ ...report, failures, passed: report.checks.filter((c) => c.ok).length, total: report.checks.length }, null, 2));
if (failures.length > 0 || report.pageErrors.length > 0) process.exitCode = 1;

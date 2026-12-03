#!/usr/bin/env node
/**
 * Browser acceptance tests for the Phase 2 UI.
 *
 *   node web/e2e/acceptance.mjs
 *
 * Runs against a real server and a throwaway database, driving the locally
 * installed Chrome (no browser download). Every check prints PASS/FAIL and the
 * process exits non-zero if any check fails.
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, STAFF, OWNER, launchBrowser, runNode, signIn, startServer } from './harness.mjs';

const PORT = Number(process.env.E2E_PORT ?? 3111);
const DB_PATH = 'var/e2e/regym-e2e.db';

const results = [];

async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`PASS  ${name}  (${Date.now() - started}ms)`);
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - started, error: error?.message ?? String(error) });
    console.log(`FAIL  ${name}  (${Date.now() - started}ms)`);
    console.log(`      ${String(error?.message ?? error).split('\n')[0]}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, what) {
  if (String(actual).trim() !== String(expected).trim()) {
    throw new Error(`${what}: expected "${expected}", got "${actual}"`);
  }
}

const server = await startServer({ port: PORT, dbPath: DB_PATH });
const { baseUrl, env } = server;

// Staff account for the permission checks (same script, different role).
await runNode(
  'server/scripts/create-owner.mjs',
  { ...env, REGYM_ACCOUNT_PASSWORD: STAFF.password },
  ['--email', STAFF.email, '--name', STAFF.name, '--role', 'staff'],
);

const browser = await launchBrowser();

try {
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ownerContext.newPage();
  page.setDefaultTimeout(12_000);
  page.setDefaultNavigationTimeout(20_000);

  // ---------------------------------------------------------------- auth ----
  await check('anonymous visitors are redirected from a protected route to /login', async () => {
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL('**/login', { timeout: 10_000 });
    await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  });

  await check('the sign-in button stays disabled until both fields are filled', async () => {
    const button = page.getByRole('button', { name: 'Sign in' });
    assert(await button.isDisabled(), 'button should start disabled');
    await page.getByLabel('Email', { exact: true }).fill(OWNER.email);
    assert(await button.isDisabled(), 'button should still be disabled without a password');
    await page.getByLabel('Password', { exact: true }).fill('x');
    assert(!(await button.isDisabled()), 'button should enable once both fields have content');
    await page.getByLabel('Password', { exact: true }).fill('');
  });

  await check('a wrong password shows a readable error and stays on the login page', async () => {
    await page.getByLabel('Email', { exact: true }).fill(OWNER.email);
    await page.getByLabel('Password', { exact: true }).fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('alert').first().waitFor({ timeout: 10_000 });
    const alertText = await page.getByRole('alert').first().innerText();
    assert(/incorrect|could not sign in/i.test(alertText), `unexpected alert: ${alertText}`);
    assert(new URL(page.url()).pathname === '/login', 'should remain on /login');
  });

  await check('the owner signs in and lands on the dashboard', async () => {
    // Signing in returns to the page that was requested while anonymous (by design),
    // so ask for the dashboard explicitly and verify that route.
    await signIn(page, OWNER, baseUrl);
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    assertEqual(new URL(page.url()).pathname, '/', 'landing route');
    await page.getByTestId('kpi-total').waitFor();
    const greeting = await page.getByRole('heading', { level: 2 }).first().innerText();
    assert(/Saravanan/i.test(greeting), `greeting should include the owner name, got "${greeting}"`);
  });

  // ----------------------------------------------------------- dashboard ----
  await check('the dashboard reports zero members on a fresh database', async () => {
    const total = await page.getByTestId('kpi-total').getByTestId('stat-value').innerText();
    assertEqual(total, '0', 'total members');
    const active = await page.getByTestId('kpi-active').getByTestId('stat-value').innerText();
    assertEqual(active, '0', 'active memberships is a real zero now that subscriptions exist');
  });

  // ------------------------------------------------------------- members ----
  await check('registering a member also sells a membership and issues a receipt', async () => {
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-member-button').click();

    await page.getByLabel('Member ID').fill('7637');
    await page.getByLabel('Full name').fill('Arun Kumar');
    await page.getByLabel('Mobile number').fill('9840011001');

    // The membership section is on by default: 1M plan + ₹500 admission = ₹1,100.
    const collect = page.locator('#member-collect');
    await collect.waitFor({ timeout: 10_000 });
    assertEqual(await collect.inputValue(), '1100', 'the amount to collect is pre-filled');

    await page.getByRole('button', { name: 'Save member' }).click();

    await page.getByTestId('toast').first().waitFor({ timeout: 10_000 });
    const toast = await page.getByTestId('toast').first().innerText();
    assert(/registered/i.test(toast), `expected a success toast, got "${toast}"`);

    // The receipt opens automatically after a paid registration.
    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ timeout: 10_000 });
    const receiptText = await page.locator('pre').first().innerText();
    assert(/Arun Kumar/.test(receiptText), 'receipt names the member');
    assert(/Paid: ₹1,100 by cash/.test(receiptText), `receipt shows the amount: ${receiptText.slice(0, 120)}`);
    assert(page.url().includes('/members'), 'still on the register');

    // Close it so the list is usable again.
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ state: 'detached', timeout: 10_000 });

    const row = page.locator('[data-testid="member-row"][data-code="7637"]');
    await row.waitFor({ timeout: 10_000 });
    assert((await row.innerText()).includes('Arun Kumar'), 'row should show the member name');
    assert(/ACTIVE/i.test(await row.innerText()), 'the member is now active, not plan-less');
  });

  await check('the dashboard total matches the database after registering', async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('kpi-total').waitFor();
    const total = await page.getByTestId('kpi-total').getByTestId('stat-value').innerText();
    assertEqual(total, '1', 'total members after one registration');
    const active = await page.getByTestId('kpi-active').getByTestId('stat-value').innerText();
    assertEqual(active, '1', 'one active membership');
    const body = await page.locator('main').innerText();
    // Labels are styled uppercase, and innerText reflects that, so match loosely.
    assert(/collected today/i.test(body), 'the money strip is present');
    assert(/₹1,100/.test(body), `collected amount missing; money strip: ${body.slice(0, 400).replace(/\s+/g, ' ')}`);
  });

  await check('a duplicate Member ID is refused with a field-level message', async () => {
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-member-button').click();
    await page.getByLabel('Member ID').fill('7637');
    await page.getByLabel('Full name').fill('Duplicate Person');
    await page.getByLabel('Mobile number').fill('9840019999');
    await page.getByRole('button', { name: 'Save member' }).click();

    await page.getByText(/already in use|already used/i).first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Cancel' }).click();
    const rows = await page.locator('[data-testid="member-row"][data-code="7637"]').count();
    assertEqual(rows, 1, 'duplicate must not create a second record');
  });

  await check('search finds members by ID, name and mobile', async () => {
    await page.getByTestId('add-member-button').click();
    await page.getByLabel('Member ID').fill('7638');
    await page.getByLabel('Full name').fill('Priya Dharshini');
    await page.getByLabel('Mobile number').fill('9840011002');
    await page.getByRole('button', { name: 'Save member' }).click();
    await page.locator('[data-testid="member-row"][data-code="7638"]').waitFor({ timeout: 10_000 });

    // Close the receipt that a paid registration opens.
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ state: 'detached', timeout: 10_000 });

    const search = page.getByLabel('Search members');

    // Wait on WHICH rows are present, not how many: two different searches can both
    // return one row, so a count-based wait would read the previous result.
    const waitForCodes = (codes) =>
      page.waitForFunction(
        (expected) => {
          const actual = [...document.querySelectorAll('[data-testid="member-row"]')].map((row) =>
            row.getAttribute('data-code'),
          );
          return actual.length === expected.length && expected.every((code) => actual.includes(code));
        },
        codes,
        { timeout: 10_000 },
      );

    await search.fill('7638');
    await waitForCodes(['7638']);

    await search.fill('priya');
    await waitForCodes(['7638']);

    await search.fill('9840011001');
    await waitForCodes(['7637']);

    await search.fill('does-not-exist');
    await page.getByText('No members match these filters').waitFor({ timeout: 10_000 });

    await search.fill('');
    await waitForCodes(['7637', '7638']);
  });

  await check('editing a member updates the register', async () => {
    await page.getByRole('button', { name: 'Edit Arun Kumar' }).click();
    await page.getByLabel('Full name').fill('Arun Kumar S');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await page.getByText('Arun Kumar S', { exact: true }).first().waitFor({ timeout: 10_000 });
    const row = page.locator('[data-testid="member-row"][data-code="7637"]');
    assert((await row.innerText()).includes('Arun Kumar S'), 'register should show the new name');
  });

  await check('archiving hides the member from the register but keeps the record', async () => {
    await page.getByRole('button', { name: 'Archive Arun Kumar S' }).click();
    await page.getByLabel('Reason').fill('shifted to Chennai');
    await page.getByRole('button', { name: 'Archive member' }).click();

    await page.getByTestId('toast').first().waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="member-row"][data-code="7637"]').length === 0);

    await page.locator('#filter-status').selectOption('archived');
    const archivedRow = page.locator('[data-testid="member-row"][data-code="7637"]');
    await archivedRow.waitFor({ timeout: 10_000 });
    assert((await archivedRow.innerText()).includes('Archived'), 'archived row should be marked');
  });

  await check('restoring brings the member back', async () => {
    await page.getByRole('button', { name: 'Restore Arun Kumar S' }).click();
    await page.getByTestId('toast').first().waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="member-row"][data-code="7637"]').length === 0);
    await page.locator('#filter-status').selectOption('active');
    await page.locator('[data-testid="member-row"][data-code="7637"]').waitFor({ timeout: 10_000 });
  });

  await check('the member profile shows identity, membership history and money', async () => {
    await page.locator('[data-testid="member-row"][data-code="7637"] a').first().click();
    await page.waitForURL(/\/members\/\d+/);
    await page.getByRole('heading', { name: 'Arun Kumar S' }).waitFor();
    const body = await page.locator('main').innerText();
    assert(body.includes('#7637'), 'profile should show the member code');
    assert(/Membership history/i.test(body), 'profile has a membership history table');
    assert(/1 Month/.test(body), 'the 1M period is listed');
    assert(/Payments/i.test(body), 'profile has a payments table');
    assert(/RE-\d{4}-0001/.test(body), 'the first receipt is listed');
    assert(/Fully paid|Outstanding/i.test(body), 'profile shows the money summary');
  });

  // ------------------------------------------------------------- renewals ---
  await check('renewing from the queue extends the membership without losing history', async () => {
    // A member who joined ~4 weeks ago is inside the reminder window; this is the
    // case the queue exists for. (7637 joined today, so it expires next month.)
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-member-button').click();
    await page.getByLabel('Member ID').fill('7641');
    await page.getByLabel('Full name').fill('Vignesh Raja');
    await page.getByLabel('Mobile number').fill('9840011004');
    await page.getByLabel('Join date', { exact: true }).fill('2026-11-05');
    await page.getByRole('button', { name: 'Save member' }).click();
    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    await page.goto(`${baseUrl}/renewals`, { waitUntil: 'domcontentloaded' });
    const queueRow = page.locator('[data-testid="queue-row"][data-code="7641"]').first();
    await queueRow.waitFor({ timeout: 10_000 });
    await queueRow.getByRole('button', { name: 'Renew' }).click();

    await page.getByRole('dialog').waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /^Save/ }).click();

    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ timeout: 10_000 });
    const receiptText = await page.locator('pre').first().innerText();
    assert(/1 Month/.test(receiptText), 'renewal receipt shows the plan');
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // The old period is still on the profile, and there are now two.
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Search members').fill('7641');
    await page.locator('[data-testid="member-row"][data-code="7641"] a').first().click();
    await page.waitForURL(/\/members\/\d+/);
    await page.getByRole('heading', { name: 'Vignesh Raja' }).waitFor();
    const body = await page.locator('main').innerText();
    assert(/periods\s*2/i.test(body), `profile should report two periods: ${body.slice(0, 200).replace(/\s+/g, ' ')}`);
    assert(/renewal/i.test(body), 'the new period is marked as a renewal');
  });

  // ------------------------------------------------------------- payments ---
  await check('a part payment leaves dues that can be collected later', async () => {
    // Register a member paying only ₹200 of ₹1,100.
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-member-button').click();
    await page.getByLabel('Member ID').fill('7639');
    await page.getByLabel('Full name').fill('Meena Sundar');
    await page.getByLabel('Mobile number').fill('9840011003');
    await page.locator('#member-collect').fill('200');
    await page.getByRole('button', { name: 'Save member' }).click();

    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ timeout: 10_000 });
    const receiptText = await page.locator('pre').first().innerText();
    assert(/Balance: ₹900/.test(receiptText), `receipt should show ₹900 due: ${receiptText.slice(0, 160)}`);
    assert(/Partial|part/i.test(receiptText) === false, 'no invented wording');
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // The dues list must show it, and collecting must settle it.
    await page.goto(`${baseUrl}/payments`, { waitUntil: 'domcontentloaded' });
    const dueRow = page.locator('[data-testid="due-row"][data-code="7639"]').first();
    await dueRow.waitFor({ timeout: 10_000 });
    assert(/900/.test(await dueRow.innerText()), 'dues show ₹900 outstanding');

    await dueRow.getByTestId('collect-button').click();
    await page.getByRole('dialog').waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /^Record/ }).click();

    await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor({ timeout: 10_000 });
    const settleText = await page.locator('pre').first().innerText();
    assert(/Balance: ₹0/.test(settleText), 'the balance is settled');
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // And the dues panel is now empty for that member.
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="due-row"][data-code="7639"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
  });

  // ---------------------------------------------------------------- gate ----
  await check('gate lookup shows the membership verdict card', async () => {
    await page.goto(`${baseUrl}/gate`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Instant gate check').fill('7637');

    const result = page.getByTestId('gate-result').first();
    await result.waitFor({ timeout: 10_000 });
    assertEqual(await result.getAttribute('data-status'), 'active', 'status of a member with a valid plan');
    const text = await result.innerText();
    assert(/ACTIVE/i.test(text), `expected the green verdict label, got "${text.slice(0, 80)}"`);
    assert(text.includes('Arun Kumar S'), 'result should show the member name');
    assert(/\d+ days? left/i.test(text), `the card shows the days remaining: "${text.slice(0, 120)}"`);
  });

  await check('gate lookup reports unknown members without inventing a record', async () => {
    await page.getByLabel('Instant gate check').fill('000000');
    await page.getByText(/No member matches/i).waitFor({ timeout: 10_000 });
    assertEqual(await page.getByTestId('gate-result').count(), 0, 'no verdict card for an unknown ID');
  });

  // ------------------------------------------------------------- reports ----
  await check('reports show real money and export a CSV the spreadsheet can open', async () => {
    await page.goto(`${baseUrl}/reports`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('kpi-collected').waitFor({ timeout: 10_000 });

    const collected = await page.getByTestId('kpi-collected').innerText();
    const sold = await page.getByTestId('kpi-sold').innerText();
    assert(/₹/.test(collected), `collected is formatted money: ${collected.replace(/\s+/g, ' ')}`);
    assert(/₹/.test(sold), 'sold is formatted money');
    assert(!/Collected\s*₹0\b/i.test(collected.replace(/\s+/g, ' ')), 'money was collected earlier in this run');

    const downloadPromise = page.waitForEvent('download', { timeout: 20_000 });
    await page.getByTestId('export-payments').click();
    const download = await downloadPromise;
    assert(
      /^payments-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/.test(download.suggestedFilename()),
      `unexpected filename: ${download.suggestedFilename()}`,
    );

    const filePath = await download.path();
    const csv = readFileSync(filePath, 'utf8');
    assert(csv.startsWith('\uFEFF'), 'the file starts with a UTF-8 BOM for Excel');
    assert(/^Receipt,Paid on,Member ID,Member,/m.test(csv.replace(/^\uFEFF/, '')), 'header row with business column names');
    assert(csv.split('\r\n').filter(Boolean).length >= 2, 'at least one payment row');
    assert(/RE-\d{4}-\d{4}/.test(csv), 'receipt numbers are in the export');

    // The range presets recompute the report rather than merely redrawing it.
    await page.getByRole('button', { name: 'Last 7 days', exact: true }).click();
    await page.waitForFunction(
      () => /7 day\(s\)/.test(document.querySelector('main')?.innerText ?? ''),
      undefined,
      { timeout: 10_000 },
    );
  });

  await check('staff are refused the revenue report', async () => {
    const staffContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const staffPage = await staffContext.newPage();
    staffPage.setDefaultTimeout(12_000);
    await signIn(staffPage, STAFF, baseUrl);

    await staffPage.goto(`${baseUrl}/reports`, { waitUntil: 'domcontentloaded' });
    await staffPage.getByText('Reports are owner-only').waitFor({ timeout: 10_000 });
    assertEqual(await staffPage.getByTestId('kpi-collected').count(), 0, 'no revenue figures for staff');
    assertEqual(await staffPage.getByTestId('export-payments').count(), 0, 'no exports for staff');
    await staffContext.close();
  });

  // ------------------------------------------------------- failures/roles ----
  await check('a failed API call shows an error state with a working retry', async () => {
    const route = '**/api/v1/members?**';
    await page.route(route, (routeHandler) =>
      routeHandler.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Simulated failure', requestId: 'e2e-test' } }),
      }),
    );

    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('error-state').waitFor({ timeout: 10_000 });

    await page.unroute(route);
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('[data-testid="member-row"]').first().waitFor({ timeout: 10_000 });
  });

  await check('an expired session redirects to login instead of showing an empty page', async () => {
    await ownerContext.clearCookies();
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL('**/login', { timeout: 10_000 });
  });

  await check('staff can register members but cannot archive them', async () => {
    const staffContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const staffPage = await staffContext.newPage();
    staffPage.setDefaultTimeout(12_000);
    await signIn(staffPage, STAFF, baseUrl);

    await staffPage.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await staffPage.locator('[data-testid="member-row"]').first().waitFor({ timeout: 10_000 });
    assertEqual(await staffPage.getByTestId('add-member-button').count(), 1, 'staff can add members');
    assertEqual(await staffPage.getByRole('button', { name: /^Archive / }).count(), 0, 'staff must not see archive');

    await staffPage.locator('[data-testid="member-row"] a').first().click();
    await staffPage.waitForURL(/\/members\/\d+/);
    assertEqual(await staffPage.getByRole('button', { name: 'Archive' }).count(), 0, 'staff must not archive from the profile');
    await staffContext.close();
  });

  // ---------------------------------------------------------- responsive ----
  await check('the layout adapts to a phone viewport', async () => {
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    const mobilePage = await mobileContext.newPage();
    mobilePage.setDefaultTimeout(12_000);
    await signIn(mobilePage, OWNER, baseUrl);
    await mobilePage.getByTestId('kpi-total').waitFor();

    const sidebarVisible = await mobilePage.locator('aside').first().isVisible();
    assert(!sidebarVisible, 'the desktop sidebar must be hidden on a phone');
    assertEqual(await mobilePage.getByRole('button', { name: 'Open navigation' }).count(), 1, 'menu button');

    await mobilePage.getByRole('button', { name: 'Open navigation' }).click();
    await mobilePage.getByRole('navigation').getByRole('link', { name: 'Members' }).waitFor();

    // The member list switches from a table to cards.
    await mobilePage.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await mobilePage.locator('[data-testid="member-card"]').first().waitFor({ timeout: 10_000 });
    assert(!(await mobilePage.locator('table').first().isVisible()), 'the desktop table must be hidden on a phone');
    await mobileContext.close();
  });

  await check('signing out returns to the login page and blocks the session', async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await signIn(page, OWNER, baseUrl);
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL('**/login', { timeout: 10_000 });
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL('**/login', { timeout: 10_000 });
  });

  await ownerContext.close();
} finally {
  await browser.close();
  await server.stop();
  rmSync(join(ROOT, 'var', 'e2e'), { recursive: true, force: true });
  mkdirSync(join(ROOT, 'var', 'e2e'), { recursive: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('\nFailures:');
  for (const failure of failed) console.log(`  - ${failure.name}: ${failure.error}`);
  process.exit(1);
}

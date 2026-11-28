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
import { mkdirSync, rmSync } from 'node:fs';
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
    assertEqual(active, '\u2014', 'active memberships must read as unavailable, not zero');
  });

  // ------------------------------------------------------------- members ----
  await check('a member can be registered at the counter', async () => {
    await page.goto(`${baseUrl}/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-member-button').click();

    await page.getByLabel('Member ID').fill('7637');
    await page.getByLabel('Full name').fill('Arun Kumar');
    await page.getByLabel('Mobile number').fill('9840011001');
    await page.getByRole('button', { name: 'Save member' }).click();

    await page.getByTestId('toast').first().waitFor({ timeout: 10_000 });
    const toast = await page.getByTestId('toast').first().innerText();
    assert(/registered/i.test(toast), `expected a success toast, got "${toast}"`);

    const row = page.locator('[data-testid="member-row"][data-code="7637"]');
    await row.waitFor({ timeout: 10_000 });
    assert((await row.innerText()).includes('Arun Kumar'), 'row should show the member name');
  });

  await check('the dashboard total matches the database after registering', async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('kpi-total').waitFor();
    const total = await page.getByTestId('kpi-total').getByTestId('stat-value').innerText();
    assertEqual(total, '1', 'total members after one registration');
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

  await check('the member profile shows identity and record metadata', async () => {
    await page.locator('[data-testid="member-row"][data-code="7637"] a').first().click();
    await page.waitForURL(/\/members\/\d+/);
    await page.getByRole('heading', { name: 'Arun Kumar S' }).waitFor();
    const body = await page.locator('main').innerText();
    assert(body.includes('#7637'), 'profile should show the member code');
    assert(/No active subscription/i.test(body), 'profile should state there is no plan yet');
  });

  // ---------------------------------------------------------------- gate ----
  await check('gate lookup shows the membership verdict card', async () => {
    await page.goto(`${baseUrl}/gate`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Instant gate check').fill('7637');

    const result = page.getByTestId('gate-result').first();
    await result.waitFor({ timeout: 10_000 });
    assertEqual(await result.getAttribute('data-status'), 'no_plan', 'status of a member without a plan');
    const text = await result.innerText();
    assert(/NO ACTIVE PLAN/i.test(text), `expected the red verdict label, got "${text.slice(0, 80)}"`);
    assert(text.includes('Arun Kumar S'), 'result should show the member name');
  });

  await check('gate lookup reports unknown members without inventing a record', async () => {
    await page.getByLabel('Instant gate check').fill('000000');
    await page.getByText(/No member matches/i).waitFor({ timeout: 10_000 });
    assertEqual(await page.getByTestId('gate-result').count(), 0, 'no verdict card for an unknown ID');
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

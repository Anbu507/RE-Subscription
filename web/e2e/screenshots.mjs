#!/usr/bin/env node
/**
 * Screenshot capture for the Phase 2 report.
 *
 *   node web/e2e/screenshots.mjs
 *
 * Runs against a server seeded with demo data (never production) and writes PNGs
 * to docs/screenshots/. Demo rows exist so the gate can show all three colours;
 * the dashboard still marks subscription statistics as unavailable, because the
 * app cannot manage subscriptions until Phase 4.
 */
import { join } from 'node:path';
import { OWNER, SCREENSHOT_DIR, ensureScreenshotDir, launchBrowser, signIn, stabilise, startServer } from './harness.mjs';

const PORT = Number(process.env.SHOT_PORT ?? 3122);
const VIEWPORT = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const server = await startServer({ port: PORT, dbPath: 'var/screens/regym-demo.db', demoData: true });
const browser = await launchBrowser();
ensureScreenshotDir();

async function shot(page, name, { fullPage = false } = {}) {
  await stabilise(page);
  await page.waitForTimeout(350);
  const path = join(SCREENSHOT_DIR, name);
  await page.screenshot({ path, fullPage });
  console.log(`saved ${name}`);
}

try {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  // 1. Sign-in
  await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
  await shot(page, '01-login.png');

  // 2. Dashboard
  await signIn(page, OWNER, server.baseUrl);
  await page.goto(`${server.baseUrl}/`, { waitUntil: 'networkidle' });
  await page.getByTestId('kpi-total').waitFor();
  await shot(page, '02-dashboard.png', { fullPage: true });

  // 3. Member register
  await page.goto(`${server.baseUrl}/members`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="member-row"]').first().waitFor();
  await shot(page, '03-members.png');

  // 4. Member profile (a member with a plan and a part payment)
  await page.goto(`${server.baseUrl}/members?q=7006`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="member-row"][data-code="7006"] a').first().click();
  await page.waitForURL(/\/members\/\d+/);
  await page.getByRole('heading', { name: 'Divya Bharathi' }).waitFor();
  await shot(page, '04-member-profile.png', { fullPage: true });

  // 5-7. Gate verdicts: green, orange, red
  for (const [code, name] of [
    ['7001', '05-gate-active.png'],
    ['7003', '06-gate-expiring.png'],
    ['7005', '07-gate-expired.png'],
  ]) {
    await page.goto(`${server.baseUrl}/gate`, { waitUntil: 'networkidle' });
    await page.getByLabel('Instant gate check').fill(code);
    await page.getByTestId('gate-result').first().waitFor();
    await shot(page, name);
  }

  // 8. Renewal queue (Phase 4)
  await page.goto(`${server.baseUrl}/renewals`, { waitUntil: 'networkidle' });
  await page.getByTestId('queue-row').first().waitFor();
  await shot(page, '11-renewals.png');

  // 9. Renewal dialog: plan, dates, admission, amount, totals
  await page.getByTestId('queue-row').first().getByRole('button', { name: 'Renew' }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(400);
  await shot(page, '12-renewal-dialog.png');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // 10. Payments: cash-up, collections, dues
  await page.goto(`${server.baseUrl}/payments`, { waitUntil: 'networkidle' });
  await page.getByTestId('payment-row').first().waitFor();
  await shot(page, '13-payments.png', { fullPage: true });

  // 11. Receipt dialog (the WhatsApp share sheet source)
  await page.getByRole('button', { name: 'Receipt' }).first().click();
  await page.getByText(/Receipt RE-\d{4}-\d{4}/).first().waitFor();
  await page.waitForTimeout(300);
  await shot(page, '14-receipt.png');
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Reports (Phase 5): KPIs, chart, plan mix, aged dues + the export buttons
  await page.goto(`${server.baseUrl}/reports`, { waitUntil: 'networkidle' });
  await page.getByTestId('kpi-collected').waitFor();
  await page.waitForTimeout(400);
  await shot(page, '15-reports.png', { fullPage: true });

  // 8. Add-member dialog (the most frequent counter action)
  await page.goto(`${server.baseUrl}/members`, { waitUntil: 'networkidle' });
  await page.getByTestId('add-member-button').click();
  await page.getByLabel('Member ID').waitFor();
  await shot(page, '08-add-member.png');

  // 9-10. Phone layout
  const mobileContext = await browser.newContext({ viewport: MOBILE, isMobile: true, deviceScaleFactor: 2 });
  const mobilePage = await mobileContext.newPage();
  mobilePage.setDefaultTimeout(15_000);
  await signIn(mobilePage, OWNER, server.baseUrl);
  await mobilePage.goto(`${server.baseUrl}/`, { waitUntil: 'networkidle' });
  await mobilePage.getByTestId('kpi-total').waitFor();
  await shot(mobilePage, '09-mobile-dashboard.png');

  await mobilePage.goto(`${server.baseUrl}/gate`, { waitUntil: 'networkidle' });
  await mobilePage.getByLabel('Instant gate check').fill('7003');
  await mobilePage.getByTestId('gate-result').first().waitFor();
  await shot(mobilePage, '10-mobile-gate.png');

  await mobileContext.close();
  await context.close();
} finally {
  await browser.close();
  await server.stop();
}

/**
 * Reference data seed. Idempotent by design:
 *   - plans are inserted once (`ON CONFLICT(code) DO NOTHING`), so the owner's
 *     later price edits are never overwritten by a deploy;
 *   - settings are inserted once (`ON CONFLICT(key) DO NOTHING`) for the same reason.
 *
 * Prices are the owner's real ones (confirmed 2026-11-27) and are stored in paise.
 */

export const PLAN_SEED = Object.freeze([
  { code: '1M', name: '1 Month', durationMonths: 1, durationDays: 0, pricePaise: 60_000, sortOrder: 1 },
  { code: '3M', name: '3 Months', durationMonths: 3, durationDays: 0, pricePaise: 150_000, sortOrder: 2 },
  { code: '6M', name: '6 Months', durationMonths: 6, durationDays: 0, pricePaise: 200_000, sortOrder: 3 },
  { code: '1Y', name: '1 Year', durationMonths: 12, durationDays: 0, pricePaise: 350_000, sortOrder: 4 },
]);

export const SETTINGS_SEED = Object.freeze({
  'gym.name': 'RE GYM',
  'gym.address': '',
  'gym.phone': '',
  'locale.currency': 'INR',
  'locale.timezone': 'Asia/Kolkata',
  'billing.admission_fee_paise': 50_000,
  'membership.expiring_window_days': 7,
  'membership.grace_days': 0,
  'receipt.prefix': 'RE',
});

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{now?: () => string}} [options]
 * @returns {{plansInserted:number, settingsInserted:number}}
 */
export function seedReferenceData(db, { now = () => new Date().toISOString() } = {}) {
  const timestamp = now();

  const insertPlan = db.prepare(`
    INSERT INTO plans (code, name, duration_months, duration_days, price_paise, is_active, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(code) DO NOTHING
  `);

  const insertSetting = db.prepare(`
    INSERT INTO settings (key, value, updated_at, updated_by)
    VALUES (?, ?, ?, NULL)
    ON CONFLICT(key) DO NOTHING
  `);

  let plansInserted = 0;
  let settingsInserted = 0;

  for (const plan of PLAN_SEED) {
    const result = insertPlan.run(
      plan.code,
      plan.name,
      plan.durationMonths,
      plan.durationDays,
      plan.pricePaise,
      plan.sortOrder,
      timestamp,
      timestamp,
    );
    plansInserted += Number(result.changes ?? 0);
  }

  for (const [key, value] of Object.entries(SETTINGS_SEED)) {
    const result = insertSetting.run(key, JSON.stringify(value), timestamp);
    settingsInserted += Number(result.changes ?? 0);
  }

  return { plansInserted, settingsInserted };
}

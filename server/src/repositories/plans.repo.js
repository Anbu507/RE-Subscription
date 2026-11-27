/**
 * Plans repository. Read-only in Phase 1 (the catalogue is seeded); write
 * operations arrive with the subscription module in Phase 4.
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{includeInactive?: boolean}} [options]
 */
export function list(db, { includeInactive = false } = {}) {
  const where = includeInactive ? '' : 'WHERE is_active = 1';
  return db
    .prepare(`
      SELECT id, code, name, duration_months, duration_days, price_paise, is_active, sort_order
      FROM plans ${where}
      ORDER BY sort_order ASC, price_paise ASC
    `)
    .all();
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} code */
export function findByCode(db, code) {
  return db.prepare('SELECT * FROM plans WHERE code = ?').get(String(code)) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findById(db, id) {
  return db.prepare('SELECT * FROM plans WHERE id = ?').get(id) ?? null;
}

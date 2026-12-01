/**
 * Receipt numbering.
 *
 * Gapless per calendar year, allocated inside the payment transaction. SQLite
 * serialises writers, so two staff taking money at the same moment cannot receive
 * the same number.
 *
 * Format: `<prefix>-<year>-0001` (prefix from settings, default "RE").
 */

/**
 * Reserve the next receipt number. MUST be called inside the transaction that
 * inserts the payment, or a rolled-back payment would burn a number.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{year: string, prefix: string}} options
 * @returns {string}
 */
export function nextReceiptNo(db, { year, prefix }) {
  const name = `receipt:${year}`;
  const existing = db.prepare('SELECT prefix, next_value, width FROM sequences WHERE name = ?').get(name);

  if (!existing) {
    const fullPrefix = `${prefix}-${year}-`;
    db.prepare('INSERT INTO sequences (name, prefix, next_value, width) VALUES (?, ?, ?, ?)').run(
      name,
      fullPrefix,
      2,
      4,
    );
    return `${fullPrefix}${String(1).padStart(4, '0')}`;
  }

  // Guard against a corrupted counter rather than silently reissuing a number.
  const used = db.prepare('SELECT COUNT(*) AS total FROM payments WHERE receipt_no LIKE ?').get(`${existing.prefix}%`);
  const safeNext = Math.max(existing.next_value, Number(used?.total ?? 0) + 1);

  db.prepare('UPDATE sequences SET next_value = ? WHERE name = ?').run(safeNext + 1, name);
  return `${existing.prefix}${String(safeNext).padStart(existing.width, '0')}`;
}

/** Progression of receipt numbers, used by tests and the settings screen. */
export function peekSequence(db, { year, prefix }) {
  const name = `receipt:${year}`;
  const row = db.prepare('SELECT prefix, next_value, width FROM sequences WHERE name = ?').get(name);
  if (!row) return { next: `${prefix}-${year}-${String(1).padStart(4, '0')}`, value: 1 };
  return { next: `${row.prefix}${String(row.next_value).padStart(row.width, '0')}`, value: row.next_value };
}

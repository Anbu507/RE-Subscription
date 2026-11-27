/**
 * Settings repository. Values are stored JSON-encoded in a key/value table so
 * the owner can change the gym name, admission fee or expiring window without a
 * deployment.
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {Record<string, unknown>}
 */
export function getAll(db) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const row of db.prepare('SELECT key, value FROM settings ORDER BY key').all()) {
    out[row.key] = safeParse(row.value);
  }
  return out;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} key @param {unknown} fallback */
export function get(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? safeParse(row.value) : fallback;
}

/**
 * Upsert several settings in one statement batch (called inside a transaction by
 * the service).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Record<string, unknown>} entries
 * @param {{updatedAt:string, updatedBy:number|null}} meta
 */
export function setMany(db, entries, { updatedAt, updatedBy }) {
  const statement = db.prepare(`
    INSERT INTO settings (key, value, updated_at, updated_by)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `);
  let changed = 0;
  for (const [key, value] of Object.entries(entries)) {
    changed += Number(statement.run(key, JSON.stringify(value), updatedAt, updatedBy ?? null).changes ?? 0);
  }
  return changed;
}

/** @param {string} raw */
function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

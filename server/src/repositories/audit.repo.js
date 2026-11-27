/**
 * Audit repository. Append-only: the table has triggers that abort UPDATE and
 * DELETE, so this repository deliberately exposes no such functions (ADR-0008).
 *
 * `actor_label` is a snapshot string ("owner: name <email>") so the trail still
 * reads correctly after a staff account is removed.
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @param {string} entry.at          UTC instant
 * @param {number|null} entry.userId
 * @param {string} entry.actorLabel
 * @param {string} entry.action      e.g. member.create
 * @param {string} entry.entity      member | subscription | payment | plan | settings | user | auth
 * @param {string|null} [entry.entityId]
 * @param {object|null} [entry.before]
 * @param {object|null} [entry.after]
 * @param {string|null} [entry.ip]
 */
export function insert(db, entry) {
  const result = db
    .prepare(`
      INSERT INTO audit_log (at, user_id, actor_label, action, entity, entity_id, before_json, after_json, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      entry.at,
      entry.userId ?? null,
      entry.actorLabel,
      entry.action,
      entry.entity,
      entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
      entry.before ? JSON.stringify(entry.before) : null,
      entry.after ? JSON.stringify(entry.after) : null,
      entry.ip ?? null,
    );
  return Number(result.lastInsertRowid);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} [filters]
 * @param {string} [filters.entity]
 * @param {string} [filters.entityId]
 * @param {string} [filters.action]
 * @param {string} [filters.from]   ISO instant (inclusive)
 * @param {string} [filters.to]     ISO instant (inclusive)
 * @param {number} [filters.page]
 * @param {number} [filters.pageSize]
 */
export function list(db, filters = {}) {
  const where = [];
  const values = [];

  if (filters.entity) {
    where.push('entity = ?');
    values.push(filters.entity);
  }
  if (filters.entityId) {
    where.push('entity_id = ?');
    values.push(String(filters.entityId));
  }
  if (filters.action) {
    where.push('action = ?');
    values.push(filters.action);
  }
  if (filters.from) {
    where.push('at >= ?');
    values.push(filters.from);
  }
  if (filters.to) {
    where.push('at <= ?');
    values.push(filters.to);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(Number(filters.page) || 1, 1);
  const pageSize = Math.min(Math.max(Number(filters.pageSize) || 25, 1), 100);

  const rows = db
    .prepare(`
      SELECT id, at, user_id, actor_label, action, entity, entity_id, before_json, after_json, ip
      FROM audit_log ${whereSql}
      ORDER BY id DESC LIMIT ? OFFSET ?
    `)
    .all(...values, pageSize, (page - 1) * pageSize);

  const total = Number(db.prepare(`SELECT COUNT(*) AS total FROM audit_log ${whereSql}`).get(...values)?.total ?? 0);

  return {
    rows: rows.map((row) => ({
      ...row,
      before: row.before_json ? JSON.parse(row.before_json) : null,
      after: row.after_json ? JSON.parse(row.after_json) : null,
      before_json: undefined,
      after_json: undefined,
    })),
    total,
    page,
    pageSize,
  };
}

/**
 * Everything that ever happened to one entity, oldest first.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} entity
 * @param {string|number} entityId
 */
export function historyFor(db, entity, entityId) {
  return db
    .prepare('SELECT * FROM audit_log WHERE entity = ? AND entity_id = ? ORDER BY id ASC')
    .all(entity, String(entityId));
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function count(db) {
  return Number(db.prepare('SELECT COUNT(*) AS total FROM audit_log').get()?.total ?? 0);
}

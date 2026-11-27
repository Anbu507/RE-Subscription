/**
 * Sessions repository.
 *
 * `id` is sha256(token) — the raw token never touches the database, so a dump
 * cannot be replayed (ADR-0007).
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{id:string, userId:number, createdAt:string, expiresAt:string, lastSeenAt:string, ip?:string|null, userAgent?:string|null}} session
 */
export function create(db, session) {
  db.prepare(`
    INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent, revoked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    session.id,
    session.userId,
    session.createdAt,
    session.expiresAt,
    session.lastSeenAt,
    session.ip ?? null,
    session.userAgent ? String(session.userAgent).slice(0, 255) : null,
  );
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} id */
export function findById(db, id) {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) ?? null;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} id
 * @param {string} lastSeenAt
 */
export function touch(db, id, lastSeenAt) {
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(lastSeenAt, id);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} id @param {string} revokedAt */
export function revoke(db, id, revokedAt) {
  return Number(db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(revokedAt, id).changes ?? 0);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} userId
 * @param {string} revokedAt
 * @param {string} [exceptId]
 */
export function revokeAllForUser(db, userId, revokedAt, exceptId = '') {
  return Number(
    db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id <> ?')
      .run(revokedAt, userId, exceptId).changes ?? 0,
  );
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} userId
 * @param {string} now
 */
export function listActiveForUser(db, userId, now) {
  return db
    .prepare(`
      SELECT id, created_at, expires_at, last_seen_at, ip, user_agent
      FROM sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
      ORDER BY last_seen_at DESC
    `)
    .all(userId, now);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} now */
export function purgeExpired(db, now) {
  return Number(
    db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL').run(now).changes ?? 0,
  );
}

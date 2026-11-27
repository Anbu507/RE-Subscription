/** Users repository — accounts only, no business logic. */

const PUBLIC_COLUMNS = 'id, email, name, role, is_active, last_login_at, created_at, updated_at';

/** @param {import('node:sqlite').DatabaseSync} db @param {string} email */
export function findByEmail(db, email) {
  return db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(String(email ?? '').trim()) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id */
export function findPublicById(db, id) {
  return db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`).get(id) ?? null;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{email:string,name:string,passwordHash:string,role:string,createdAt:string,updatedAt:string}} user
 */
export function insert(db, user) {
  const result = db
    .prepare(`
      INSERT INTO users (email, name, password_hash, role, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `)
    .run(user.email, user.name, user.passwordHash, user.role, user.createdAt, user.updatedAt);
  return Number(result.lastInsertRowid);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} id
 * @param {{name?:string, role?:string, isActive?:number}} patch
 * @param {string} updatedAt
 */
export function updateProfile(db, id, patch, updatedAt) {
  const sets = [];
  const values = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    values.push(patch.name);
  }
  if (patch.role !== undefined) {
    sets.push('role = ?');
    values.push(patch.role);
  }
  if (patch.isActive !== undefined) {
    sets.push('is_active = ?');
    values.push(patch.isActive);
  }
  if (sets.length === 0) return 0;
  return Number(
    db.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...values, updatedAt, id)
      .changes ?? 0,
  );
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id @param {string} hash @param {string} updatedAt */
export function updatePassword(db, id, hash, updatedAt) {
  return Number(
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, updatedAt, id).changes ?? 0,
  );
}

/** @param {import('node:sqlite').DatabaseSync} db @param {number} id @param {string|null} lastLoginAt */
export function recordSuccessfulLogin(db, id, lastLoginAt) {
  db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(
    lastLoginAt,
    id,
  );
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} id
 * @param {number} failedAttempts
 * @param {string|null} lockedUntil
 */
export function recordFailedLogin(db, id, failedAttempts, lockedUntil) {
  db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(
    failedAttempts,
    lockedUntil,
    id,
  );
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function list(db) {
  return db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users ORDER BY role DESC, name COLLATE NOCASE`).all();
}

/**
 * Used to prevent disabling/demoting the last owner.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} [excludeId]
 */
export function countActiveOwners(db, excludeId = 0) {
  const row = db
    .prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'owner' AND is_active = 1 AND id <> ?")
    .get(excludeId);
  return Number(row?.total ?? 0);
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function countAll(db) {
  return Number(db.prepare('SELECT COUNT(*) AS total FROM users').get()?.total ?? 0);
}

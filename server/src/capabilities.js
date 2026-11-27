/**
 * Capabilities are the authorisation vocabulary. Roles map to sets of them, and
 * every mutating route names the capability it needs — the check happens on the
 * server, always (ADR-0007). The frontend receives the same map from /auth/me and
 * hides what cannot be done, but hiding is cosmetic; this file decides.
 *
 * Owner: everything.
 * Staff: the counter workflow (register, renew, collect, look up) — not archiving,
 *        voiding money, revenue reports, imports/exports, or settings.
 */

export const CAPABILITIES = Object.freeze([
  'members.read',
  'members.write',
  'members.archive',
  'gate.lookup',
  'subscriptions.write',
  'subscriptions.cancel',
  'payments.read',
  'payments.write',
  'payments.void',
  'plans.read',
  'plans.write',
  'reports.daily',
  'reports.pending',
  'reports.revenue',
  'reports.admissions',
  'settings.read',
  'settings.write',
  'users.write',
  'audit.read',
  'import',
  'export',
]);

const OWNER = new Set(CAPABILITIES);

const STAFF = new Set([
  'members.read',
  'members.write',
  'gate.lookup',
  'subscriptions.write',
  'payments.read',
  'payments.write',
  'plans.read',
  'reports.daily',
  'reports.pending',
  'settings.read',
]);

export const ROLES = Object.freeze({ owner: OWNER, staff: STAFF });

/** @param {string} role */
export function permissionsForRole(role) {
  const set = ROLES[role];
  if (!set) return {};
  /** @type {Record<string, boolean>} */
  const map = {};
  for (const capability of CAPABILITIES) map[capability] = set.has(capability);
  return map;
}

/** @param {string} role @param {string} capability */
export function roleHasCapability(role, capability) {
  return Boolean(ROLES[role]?.has(capability));
}

/**
 * Defence in depth: capability maps are defined here, not in the database, so a
 * role rename cannot silently widen access. Anything unknown is denied.
 * @param {{role:string}|null|undefined} user
 * @param {string} capability
 */
export function userHasCapability(user, capability) {
  if (!user || user.is_active === 0) return false;
  return roleHasCapability(user.role, capability);
}

/**
 * Audit service. Every important write records a row in the SAME transaction as
 * the change, so the trail can never disagree with the data.
 */
import * as auditRepo from '../repositories/audit.repo.js';

/**
 * Actor snapshot for the trail; survives deletion/deactivation of the user row.
 * @param {{user: {id:number, name:string, email:string, role:string}} | null | undefined} auth
 */
export function actorLabel(auth) {
  if (!auth?.user) return 'anonymous';
  return `${auth.user.role}: ${auth.user.name} <${auth.user.email}>`;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @param {{user: {id:number}} | null} [entry.auth]
 * @param {string} entry.action
 * @param {string} entry.entity
 * @param {string|number|null} [entry.entityId]
 * @param {object|null} [entry.before]
 * @param {object|null} [entry.after]
 * @param {string|null} [entry.ip]
 * @param {string} entry.at
 */
export function record(db, entry) {
  return auditRepo.insert(db, {
    at: entry.at,
    userId: entry.auth?.user?.id ?? null,
    actorLabel: actorLabel(entry.auth),
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.ip ?? null,
  });
}

/** @param {import('node:sqlite').DatabaseSync} db @param {object} filters */
export function list(db, filters) {
  return auditRepo.list(db, filters);
}

/** @param {import('node:sqlite').DatabaseSync} db @param {string} entity @param {string|number} entityId */
export function historyFor(db, entity, entityId) {
  return auditRepo.historyFor(db, entity, entityId).map((row) => ({
    id: row.id,
    at: row.at,
    actor: row.actor_label,
    action: row.action,
    entity: row.entity,
    entity_id: row.entity_id,
    before: row.before_json ? safeParse(row.before_json) : null,
    after: row.after_json ? safeParse(row.after_json) : null,
  }));
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * User account service (owner-only). Guards against locking the gym out:
 * the last active owner can never be demoted or disabled, and nobody can disable
 * their own account.
 */
import { AppError } from '../lib/errors.js';
import { hashPassword, passwordProblems } from '../lib/password.js';
import * as usersRepo from '../repositories/users.repo.js';
import * as sessionsRepo from '../repositories/sessions.repo.js';
import { transaction } from '../db/index.js';
import * as audit from './audit.service.js';

/**
 * @param {{db: import('node:sqlite').DatabaseSync, config: object, now: () => Date}} deps
 */
export function createUsersService({ db, config, now }) {
  const isoNow = () => now().toISOString();

  function list() {
    return usersRepo.list(db);
  }

  /**
   * @param {object} params
   * @param {{email:string,name:string,role:string,password:string}} params.input
   * @param {{user:{id:number}}} params.auth
   * @param {string|null} [params.ip]
   */
  async function create({ input, auth, ip = null }) {
    const passwordIssue = passwordProblems(input.password, { email: input.email, name: input.name });
    if (passwordIssue.length > 0) {
      throw AppError.validation({ password: passwordIssue.join(' ') });
    }
    if (usersRepo.findByEmail(db, input.email)) {
      throw new AppError('EMAIL_TAKEN', {
        message: 'An account with that email already exists.',
        fields: { email: 'Already registered.' },
      });
    }

    const timestamp = isoNow();
    const hash = await hashPassword(input.password, config.scrypt);
    const id = transaction(db, () => {
      const newId = usersRepo.insert(db, {
        email: input.email,
        name: input.name,
        passwordHash: hash,
        role: input.role,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'user.create',
        entity: 'user',
        entityId: newId,
        after: { email: input.email, name: input.name, role: input.role },
        ip,
      });
      return newId;
    });

    return usersRepo.findPublicById(db, id);
  }

  /**
   * @param {object} params
   * @param {number} params.id
   * @param {{name?:string, role?:string, is_active?:boolean}} params.input
   * @param {{user:{id:number}}} params.auth
   * @param {string|null} [params.ip]
   */
  function update({ id, input, auth, ip = null }) {
    const target = usersRepo.findById(db, id);
    if (!target) throw AppError.notFound('account');

    const nextRole = input.role ?? target.role;
    const nextActive = input.is_active === undefined ? target.is_active === 1 : Boolean(input.is_active);

    if (id === auth.user.id && (!nextActive || nextRole !== target.role)) {
      throw AppError.forbidden('You cannot change your own role or disable your own account.');
    }
    if (target.role === 'owner' && (nextRole !== 'owner' || !nextActive)) {
      if (usersRepo.countActiveOwners(db, id) === 0) {
        throw AppError.forbidden('There must always be at least one active owner.');
      }
    }

    const timestamp = isoNow();
    transaction(db, () => {
      usersRepo.updateProfile(
        db,
        id,
        {
          name: input.name,
          role: input.role,
          isActive: input.is_active === undefined ? undefined : nextActive ? 1 : 0,
        },
        timestamp,
      );
      if (!nextActive) sessionsRepo.revokeAllForUser(db, id, timestamp);
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'user.update',
        entity: 'user',
        entityId: id,
        before: { name: target.name, role: target.role, is_active: target.is_active },
        after: { name: input.name ?? target.name, role: nextRole, is_active: nextActive ? 1 : 0 },
        ip,
      });
    });

    return usersRepo.findPublicById(db, id);
  }

  /**
   * @param {object} params
   * @param {number} params.id
   * @param {string} params.newPassword
   * @param {{user:{id:number}}} params.auth
   * @param {string|null} [params.ip]
   */
  async function resetPassword({ id, newPassword, auth, ip = null }) {
    const target = usersRepo.findById(db, id);
    if (!target) throw AppError.notFound('account');

    const problems = passwordProblems(newPassword, { email: target.email, name: target.name });
    if (problems.length > 0) throw AppError.validation({ new_password: problems.join(' ') });

    const timestamp = isoNow();
    const hash = await hashPassword(newPassword, config.scrypt);
    transaction(db, () => {
      usersRepo.updatePassword(db, id, hash, timestamp);
      sessionsRepo.revokeAllForUser(db, id, timestamp);
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'user.password_reset',
        entity: 'user',
        entityId: id,
        after: { sessions_revoked: true },
        ip,
      });
    });
    return { ok: true };
  }

  return { list, create, update, resetPassword };
}

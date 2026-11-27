/**
 * Authentication service: login, logout, password change, session review.
 *
 * Security properties implemented here (ADR-0007):
 *  - unknown email and wrong password are indistinguishable (same code, and a
 *    dummy verification equalises timing);
 *  - 5 failures lock the account for 15 minutes, per-user;
 *  - sessions are server-side, hashed at rest, revocable;
 *  - a password change revokes every other session;
 *  - failures are audited without recording the attempted password.
 */
import { AppError } from '../lib/errors.js';
import {
  DUMMY_PASSWORD_HASH,
  createSessionToken,
  hashPassword,
  hashSessionToken,
  passwordProblems,
  verifyPassword,
} from '../lib/password.js';
import * as usersRepo from '../repositories/users.repo.js';
import * as sessionsRepo from '../repositories/sessions.repo.js';
import * as audit from './audit.service.js';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

/**
 * @param {{db: import('node:sqlite').DatabaseSync, config: object, now: () => Date}} deps
 */
export function createAuthService({ db, config, now }) {
  const isoNow = () => now().toISOString();

  /**
   * @param {object} params
   * @param {string} params.email
   * @param {string} params.password
   * @param {string|null} [params.ip]
   * @param {string|null} [params.userAgent]
   */
  async function login({ email, password, ip = null, userAgent = null }) {
    const user = usersRepo.findByEmail(db, email);

    if (!user) {
      // Equalise timing so an attacker cannot enumerate accounts.
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      audit.record(db, {
        at: isoNow(),
        auth: null,
        action: 'auth.login_failed',
        entity: 'auth',
        entityId: null,
        after: { email_hint: String(email).slice(0, 3) + '***', reason: 'unknown_email' },
        ip,
      });
      throw new AppError('INVALID_CREDENTIALS');
    }

    if (user.is_active === 0) {
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      throw new AppError('ACCOUNT_DISABLED');
    }

    if (user.locked_until) {
      const lockedUntilMs = Date.parse(user.locked_until);
      if (Number.isFinite(lockedUntilMs) && lockedUntilMs > now().getTime()) {
        throw new AppError('ACCOUNT_LOCKED', {
          details: { retry_after_seconds: Math.ceil((lockedUntilMs - now().getTime()) / 1000) },
        });
      }
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const failedAttempts = (user.failed_attempts ?? 0) + 1;
      const lockedUntil =
        failedAttempts >= MAX_FAILED_ATTEMPTS
          ? new Date(now().getTime() + LOCK_MINUTES * 60_000).toISOString()
          : null;
      usersRepo.recordFailedLogin(db, user.id, failedAttempts, lockedUntil);
      audit.record(db, {
        at: isoNow(),
        auth: null,
        action: 'auth.login_failed',
        entity: 'user',
        entityId: user.id,
        after: { attempts: failedAttempts, locked: Boolean(lockedUntil) },
        ip,
      });

      if (lockedUntil) {
        throw new AppError('ACCOUNT_LOCKED', { details: { retry_after_seconds: LOCK_MINUTES * 60 } });
      }
      throw new AppError('INVALID_CREDENTIALS');
    }

    // Success: reset counters, mint a session.
    usersRepo.recordSuccessfulLogin(db, user.id, isoNow());
    const token = createSessionToken();
    const createdAt = isoNow();
    const expiresAt = new Date(now().getTime() + config.sessionTtlHours * 3_600_000).toISOString();
    sessionsRepo.create(db, {
      id: hashSessionToken(token),
      userId: user.id,
      createdAt,
      expiresAt,
      lastSeenAt: createdAt,
      ip,
      userAgent,
    });
    audit.record(db, {
      at: createdAt,
      auth: { user },
      action: 'auth.login',
      entity: 'user',
      entityId: user.id,
      ip,
    });

    return {
      user: usersRepo.findPublicById(db, user.id),
      token,
      expiresAt,
    };
  }

  /** @param {string|null} tokenHash */
  function logout(tokenHash) {
    if (!tokenHash) return { revoked: 0 };
    return { revoked: sessionsRepo.revoke(db, tokenHash, isoNow()) };
  }

  /**
   * @param {object} params
   * @param {{user:{id:number,name:string,role:string}}} params.auth
   * @param {string} params.currentPassword
   * @param {string} params.newPassword
   * @param {string} [params.currentTokenHash]
   */
  async function changePassword({ auth, currentPassword, newPassword, currentTokenHash = '' }) {
    const user = usersRepo.findById(db, auth.user.id);
    if (!user) throw new AppError('NOT_FOUND', { message: 'That account no longer exists.' });

    const ok = await verifyPassword(currentPassword, user.password_hash);
    if (!ok) throw new AppError('INVALID_CREDENTIALS', { message: 'Your current password is incorrect.' });

    const problems = passwordProblems(newPassword, { email: user.email, name: user.name });
    if (problems.length > 0) throw AppError.validation({ new_password: problems.join(' ') });

    const hash = await hashPassword(newPassword, config.scrypt);
    usersRepo.updatePassword(db, user.id, hash, isoNow());
    const revoked = sessionsRepo.revokeAllForUser(db, user.id, isoNow(), currentTokenHash);
    audit.record(db, {
      at: isoNow(),
      auth,
      action: 'user.password_changed',
      entity: 'user',
      entityId: user.id,
      after: { sessions_revoked: revoked },
    });
    return { sessionsRevoked: revoked };
  }

  /** @param {number} userId */
  function listSessions(userId) {
    return sessionsRepo.listActiveForUser(db, userId, isoNow());
  }

  /**
   * @param {object} params
   * @param {{user:{id:number}}} params.auth
   * @param {string} params.sessionId
   * @param {boolean} [params.allowAnyUser] owner may revoke any session
   */
  function revokeSession({ auth, sessionId, allowAnyUser = false }) {
    const session = sessionsRepo.findById(db, sessionId);
    if (!session) throw new AppError('NOT_FOUND', { message: 'That session no longer exists.' });
    if (!allowAnyUser && session.user_id !== auth.user.id) throw new AppError('FORBIDDEN');
    const revoked = sessionsRepo.revoke(db, sessionId, isoNow());
    audit.record(db, {
      at: isoNow(),
      auth,
      action: 'user.session_revoked',
      entity: 'user',
      entityId: session.user_id,
      after: { session: sessionId.slice(0, 12) },
    });
    return { revoked };
  }

  return { login, logout, changePassword, listSessions, revokeSession };
}

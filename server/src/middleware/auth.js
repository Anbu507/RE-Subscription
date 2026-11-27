/**
 * Authentication and authorisation middleware.
 *
 * The session cookie is opaque: the database stores only sha256(token). Every
 * request re-checks the session against the database, so revocation (logout,
 * password change, staff leaving) takes effect immediately.
 *
 * Authorisation is *always* evaluated here on the server; the client's copy of
 * the capability map is presentational only (ADR-0007).
 */
import { hashSessionToken } from '../lib/password.js';
import { parseCookieHeader } from './security.js';
import { userHasCapability } from '../capabilities.js';
import * as sessionsRepo from '../repositories/sessions.repo.js';
import * as usersRepo from '../repositories/users.repo.js';
import { AppError } from '../lib/errors.js';

const TOUCH_INTERVAL_MS = 60_000;

/**
 * Resolve the session (if any) and attach `req.auth`.
 *
 * @param {object} options
 * @param {import('node:sqlite').DatabaseSync} options.db
 * @param {{cookieName:string, sessionIdleMinutes:number, isProduction:boolean}} options.config
 * @param {() => Date} options.now
 */
export function attachSession({ db, config, now }) {
  return (req, _res, next) => {
    req.auth = null;
    const cookies = parseCookieHeader(req.get('cookie'));
    const token = cookies[config.cookieName];
    if (!token) return next();

    const nowDate = now();
    const sessionId = hashSessionToken(token);
    const session = sessionsRepo.findById(db, sessionId);
    if (!session) return next();

    if (session.revoked_at) return next();

    const nowMs = nowDate.getTime();
    const expiresMs = Date.parse(session.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return next();

    const idleMs = config.sessionIdleMinutes * 60_000;
    const lastSeenMs = Date.parse(session.last_seen_at);
    if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > idleMs) {
      // Idle timeout: revoke so a forgotten phone cannot be used days later.
      sessionsRepo.revoke(db, sessionId, nowDate.toISOString());
      return next();
    }

    const user = usersRepo.findById(db, session.user_id);
    if (!user || user.is_active === 0) return next();

    if (nowMs - lastSeenMs > TOUCH_INTERVAL_MS) {
      try {
        sessionsRepo.touch(db, sessionId, nowDate.toISOString());
      } catch {
        // A failed touch must not fail the request.
      }
    }

    req.auth = { user, session, tokenHash: sessionId };
    return next();
  };
}

/** Reject anonymous requests. */
export function requireAuth(req, _res, next) {
  if (!req.auth) return next(new AppError('UNAUTHENTICATED'));
  return next();
}

/**
 * Require a named capability. Also implies authentication.
 * @param {string} capability
 */
export function requireCapability(capability) {
  return (req, _res, next) => {
    if (!req.auth) return next(new AppError('UNAUTHENTICATED'));
    if (!userHasCapability(req.auth.user, capability)) return next(new AppError('FORBIDDEN'));
    return next();
  };
}

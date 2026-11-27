/**
 * Auth routes: login, logout, identity, password, session review.
 */
import { Router } from 'express';
import { bodyOf, changePasswordSchema, idParam, loginSchema } from '../lib/validation.js';
import { requireAuth } from '../middleware/auth.js';
import { serializeCookie } from '../middleware/security.js';
import { permissionsForRole } from '../capabilities.js';
import { AppError } from '../lib/errors.js';

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/auth.service.js').createAuthService>} deps.authService
 * @param {object} deps.config
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 * @param {import('express').RequestHandler} deps.loginLimiter
 */
export function createAuthRouter({ authService, config, clientIp, loginLimiter }) {
  const router = Router();

  const cookieOptions = (maxAgeSeconds) => ({
    secure: config.cookieSecure,
    maxAgeSeconds,
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const input = bodyOf(loginSchema, req);
    const { user, token, expiresAt } = await authService.login({
      email: input.email,
      password: input.password,
      ip: clientIp(req),
      userAgent: req.get('user-agent') ?? null,
    });

    res.setHeader(
      'Set-Cookie',
      serializeCookie(config.cookieName, token, cookieOptions(config.sessionTtlHours * 3600)),
    );
    res.status(200).json({
      data: {
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        capabilities: permissionsForRole(user.role),
        expires_at: expiresAt,
      },
    });
  });

  router.post('/logout', requireAuth, (req, res) => {
    authService.logout(req.auth.tokenHash);
    res.setHeader('Set-Cookie', serializeCookie(config.cookieName, '', cookieOptions(0)));
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    const { user, session } = req.auth;
    res.json({
      data: {
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        capabilities: permissionsForRole(user.role),
        session: {
          expires_at: session.expires_at,
          last_seen_at: session.last_seen_at,
        },
      },
    });
  });

  router.post('/password', requireAuth, async (req, res) => {
    const input = bodyOf(changePasswordSchema, req);
    const result = await authService.changePassword({
      auth: req.auth,
      currentPassword: input.current_password,
      newPassword: input.new_password,
      currentTokenHash: req.auth.tokenHash,
    });
    res.json({ data: { sessions_revoked: result.sessionsRevoked } });
  });

  router.get('/sessions', requireAuth, (req, res) => {
    res.json({ data: authService.listSessions(req.auth.user.id) });
  });

  router.delete('/sessions/:id', requireAuth, (req, res) => {
    const sessionId = String(req.params.id ?? '');
    if (!/^[a-f0-9]{64}$/.test(sessionId)) throw AppError.validation({ id: 'Invalid session id.' });
    authService.revokeSession({ auth: req.auth, sessionId });
    res.status(204).end();
  });

  return router;
}

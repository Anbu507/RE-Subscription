/**
 * Application assembly. Exported as a factory so tests can build an app against
 * a temporary database and an injected clock.
 *
 * Middleware order matters and is deliberate:
 *   request id -> security headers -> body parsing -> cookies/session
 *   -> CSRF -> rate limit -> routes -> 404 -> error handler
 */
import express from 'express';
import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { AppError } from './lib/errors.js';
import { createLogger } from './lib/logger.js';
import { attachSession } from './middleware/auth.js';
import { createErrorHandler } from './middleware/errorHandler.js';
import { createRateLimiter, csrfGuard, requestId, securityHeaders } from './middleware/security.js';
import { createAuthService } from './services/auth.service.js';
import { createMembersService } from './services/members.service.js';
import { createPaymentsService } from './services/payments.service.js';
import { createReportsService } from './services/reports.service.js';
import { createSubscriptionsService } from './services/subscriptions.service.js';
import { createUsersService } from './services/users.service.js';
import { createDashboardService } from './services/dashboard.service.js';
import { createSettingsService } from './services/settings.service.js';
import * as auditService from './services/audit.service.js';
import * as plansRepo from './repositories/plans.repo.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createGateRouter, createMembersRouter } from './routes/members.routes.js';
import { createPaymentsRouter } from './routes/payments.routes.js';
import { createExportsRouter, createReportsRouter } from './routes/reports.routes.js';
import { createRenewalsRouter, createSubscriptionsRouter } from './routes/subscriptions.routes.js';
import { createAuditRouter, createPlansRouter, createSettingsRouter, createUsersRouter } from './routes/admin.routes.js';
import { createDashboardRouter } from './routes/dashboard.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { PROJECT_ROOT } from './config.js';

/**
 * @param {object} options
 * @param {import('node:sqlite').DatabaseSync} options.db
 * @param {object} options.config
 * @param {() => Date} [options.now]
 * @param {object} [options.logger]
 * @param {{version?: string, trustedProxy?: boolean, serveWeb?: boolean}} [options.meta]
 */
export function createApp({ db, config, now = () => new Date(), logger, meta = {} }) {
  const log = logger ?? createLogger({ level: config.logLevel });
  const webDist = join(PROJECT_ROOT, 'web', 'dist');
  // API tests opt out of static serving so their expectations do not depend on
  // whether somebody happened to run a frontend build first.
  const serveWeb = meta.serveWeb ?? true;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', meta.trustedProxy ?? false);

  const clientIp = (req) => {
    const forwarded = req.get('x-forwarded-for');
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return req.ip ?? req.socket?.remoteAddress ?? null;
  };

  // --- base middleware -------------------------------------------------------
  app.use(requestId());
  app.use(securityHeaders({ isProduction: config.isProduction }));
  app.use(express.json({ limit: '100kb' }));
  app.use((req, _res, next) => {
    req.clientIp = clientIp(req);
    next();
  });

  // --- rate limiters ---------------------------------------------------------
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 5,
    key: (req) => `login:${req.clientIp}:${String(req.body?.email ?? '').toLowerCase()}`,
  });
  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 300,
    key: (req) => `api:${req.clientIp}`,
  });

  // --- services --------------------------------------------------------------
  const authService = createAuthService({ db, config, now });
  const paymentsService = createPaymentsService({ db, config, now });
  const subscriptionsService = createSubscriptionsService({ db, config, now });
  const membersService = createMembersService({ db, config, now, subscriptionsService, paymentsService });
  const reportsService = createReportsService({ db, config, now });
  const usersService = createUsersService({ db, config, now });
  const settingsService = createSettingsService({ db, now });
  const dashboardService = createDashboardService({ db, config, now });

  // --- session + CSRF --------------------------------------------------------
  app.use(attachSession({ db, config, now }));

  // --- routes ----------------------------------------------------------------
  const api = express.Router();
  api.use('/health', createHealthRouter({ db, meta: { version: meta.version ?? '1.0.0', nodeEnv: config.nodeEnv } }));
  api.use(csrfGuard({ appOrigins: config.appOrigins }));
  api.use(apiLimiter);
  api.use('/auth', createAuthRouter({ authService, config, clientIp, loginLimiter }));
  api.use('/members', createMembersRouter({ membersService, subscriptionsService, clientIp }));
  api.use('/renewals', createRenewalsRouter({ subscriptionsService }));
  api.use('/subscriptions', createSubscriptionsRouter({ subscriptionsService, clientIp }));
  api.use('/payments', createPaymentsRouter({ paymentsService, clientIp }));
  api.use('/reports', createReportsRouter({ reportsService }));
  api.use('/exports', createExportsRouter({ reportsService, clientIp }));
  api.use('/gate', createGateRouter({ membersService }));
  api.use('/users', createUsersRouter({ usersService, clientIp }));
  api.use('/settings', createSettingsRouter({ settingsService, clientIp }));
  api.use('/plans', createPlansRouter({ db, plansRepo }));
  api.use('/audit', createAuditRouter({ db, auditService }));
  api.use('/dashboard', createDashboardRouter({ dashboardService }));

  app.use('/api/v1', api);

  // --- static SPA (same origin as the API: first-party cookies, no CORS) ------
  if (serveWeb && existsSync(join(webDist, 'index.html'))) {
    app.use(
      express.static(webDist, {
        index: false,
        setHeaders(res, filePath) {
          // Vite fingerprints everything under /assets, so it can be cached forever.
          if (filePath.includes(`${sep}assets${sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );

    // Client-side routing: every non-API GET returns the shell so /members/12 works
    // on a hard refresh.
    app.get(/^(?!\/api).*/, (req, res, next) => {
      if (req.method !== 'GET') return next();
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(join(webDist, 'index.html'));
    });
  } else {
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      if (req.path.startsWith('/api')) return next(new AppError('ROUTE_NOT_FOUND'));
      return res.status(503).json({
        error: {
          code: 'WEB_NOT_BUILT',
          message: 'The web application has not been built yet. Run: pnpm build',
          requestId: req.id,
        },
      });
    });
  }

  app.use(createErrorHandler({ logger: log, config }));

  // Expose internals for tests without re-wiring anything.
  app.locals.services = { authService, membersService, usersService, settingsService, dashboardService };
  app.locals.logger = log;

  return app;
}

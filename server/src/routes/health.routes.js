/**
 * Liveness/readiness for uptime monitoring. Deliberately unauthenticated and
 * cheap: it must answer even when the app is unhealthy.
 */
import { Router } from 'express';
import { currentVersion } from '../db/migrate.js';
import { integrityCheck } from '../db/index.js';

/**
 * @param {object} deps
 * @param {import('node:sqlite').DatabaseSync} deps.db
 * @param {{version: string, nodeEnv: string}} deps.meta
 */
export function createHealthRouter({ db, meta }) {
  const router = Router();

  router.get('/', (_req, res) => {
    let dbStatus = 'ok';
    let schemaVersion = 0;
    try {
      const check = integrityCheck(db);
      dbStatus = check.length === 1 && check[0] === 'ok' ? 'ok' : 'corrupt';
      schemaVersion = currentVersion(db);
    } catch {
      dbStatus = 'error';
    }

    const healthy = dbStatus === 'ok';
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      version: meta.version,
      env: meta.nodeEnv,
      db: dbStatus,
      schema_version: schemaVersion,
      time: new Date().toISOString(),
    });
  });

  return router;
}

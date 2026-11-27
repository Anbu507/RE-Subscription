#!/usr/bin/env node
/**
 * HTTP entry point.
 *
 * Boot order is deliberate: validate config → open the database → migrate →
 * seed → wire the app → listen. A failure in any step stops the process with a
 * non-zero exit code, so a supervisor will not keep a broken instance alive.
 */
import { createServer } from 'node:http';
import { loadConfig } from './config.js';
import { createLogger } from './lib/logger.js';
import { openDatabase } from './db/index.js';
import { runMigrations, currentVersion } from './db/migrate.js';
import { seedReferenceData } from './db/seed.js';
import { createApp } from './app.js';

const VERSION = '1.0.0';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel });

const db = openDatabase({ path: config.databasePath });

const migration = runMigrations(db);
if (migration.applied.length > 0) {
  logger.info('migrations applied', { applied: migration.applied, version: currentVersion(db) });
}
const seed = seedReferenceData(db);
if (seed.plansInserted > 0 || seed.settingsInserted > 0) {
  logger.info('reference data seeded', seed);
}

const app = createApp({ db, config, logger, meta: { version: VERSION, trustedProxy: true } });
const server = createServer(app);

server.listen(config.port, () => {
  logger.info('listening', {
    port: config.port,
    env: config.nodeEnv,
    origin: config.appOrigin,
    database: config.databasePath,
    schemaVersion: currentVersion(db),
  });
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutting down', { signal });

  const forceExit = setTimeout(() => {
    logger.error('forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close(() => {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    logger.info('stopped cleanly');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled rejection', { error: reason instanceof Error ? reason : { message: String(reason) } });
});
process.on('uncaughtException', (error) => {
  logger.error('uncaught exception', { error });
  process.exitCode = 1;
  shutdown('uncaughtException');
});

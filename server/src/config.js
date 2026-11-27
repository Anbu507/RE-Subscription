/**
 * Configuration is read once at boot and validated. A misconfigured deployment
 * must fail loudly at start-up rather than at 7 a.m. when a member pays cash.
 */
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(HERE, '..', '..');

/** The gym's business timezone. Every "today" in the app is computed in this zone. */
export const BUSINESS_TIME_ZONE = 'Asia/Kolkata';

function asInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) throw new Error(`Expected an integer, received "${value}"`);
  return n;
}

function asBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function asPath(value, fallback) {
  const raw = value && String(value).trim() ? String(value) : fallback;
  return isAbsolute(raw) ? raw : resolve(PROJECT_ROOT, raw);
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const appOrigin = (env.APP_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  let appOriginUrl;
  try {
    appOriginUrl = new URL(appOrigin);
  } catch {
    throw new Error(`APP_ORIGIN is not a valid URL: "${appOrigin}"`);
  }
  if (isProduction && appOriginUrl.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must use https:// in production');
  }

  const sessionTtlHours = asInt(env.SESSION_TTL_HOURS, 168);
  if (sessionTtlHours < 1 || sessionTtlHours > 24 * 90) {
    throw new Error('SESSION_TTL_HOURS must be between 1 and 2160');
  }

  return Object.freeze({
    nodeEnv,
    isProduction,
    isTest: nodeEnv === 'test',
    port: asInt(env.PORT, 3000),
    appOrigin,
    appOriginHost: appOriginUrl.host,
    databasePath: asPath(env.DATABASE_PATH, 'var/data/regym.db'),
    sessionTtlHours,
    /** Idle expiry: a quarter of the absolute lifetime, minimum 30 minutes. */
    sessionIdleMinutes: Math.max(30, Math.round((sessionTtlHours * 60) / 4)),
    cookieName: 'regym_sid',
    cookieSecure: asBool(env.COOKIE_SECURE, isProduction),
    logLevel: env.LOG_LEVEL || 'info',
    timeZone: BUSINESS_TIME_ZONE,
    expiringWindowDays: 7,
    scrypt: Object.freeze({ N: 32768, r: 8, p: 1, keyLength: 64, maxmem: 96 * 1024 * 1024 }),
  });
}

export const config = loadConfig();

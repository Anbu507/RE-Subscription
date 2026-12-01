/**
 * Test harness: a real HTTP server over a temporary database, with an injectable
 * clock. Tests exercise the same code path as production — no mocked request
 * objects, no stubbed SQL.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { loadConfig, PROJECT_ROOT } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';
import { hashPassword } from '../src/lib/password.js';
import * as usersRepo from '../src/repositories/users.repo.js';

export const OWNER_PASSWORD = 'owner-passphrase-1';
export const STAFF_PASSWORD = 'staff-passphrase-1';

/** Repository root, so tests can look for build artefacts without hard-coded paths. */
export const ROOT = PROJECT_ROOT;

/** Quiet logger so test output stays readable. */
const silentLogger = createLogger({ level: 'silent', sink: () => {} });

/**
 * @param {object} [options]
 * @param {string} [options.nowIso]
 * @param {boolean} [options.withStaff]
 * @param {boolean} [options.serveWeb]  serve web/dist from the app under test
 * @param {string} [options.appOrigin]  APP_ORIGIN value (a comma-separated allowlist is allowed)
 */
export async function createTestContext({
  nowIso = '2026-11-27T04:30:00.000Z',
  withStaff = true,
  serveWeb = false,
  appOrigin = 'http://localhost:3000',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'regym-test-'));
  const databasePath = join(dir, 'regym.db');

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: databasePath,
    APP_ORIGIN: appOrigin,
    COOKIE_SECURE: 'false',
    LOG_LEVEL: 'silent',
    SESSION_TTL_HOURS: '168',
  });

  const db = openDatabase({ path: databasePath });
  const migrations = runMigrations(db);
  const seed = seedReferenceData(db);

  const clock = { current: new Date(nowIso) };
  const now = () => clock.current;

  const ownerHash = await hashPassword(OWNER_PASSWORD);
  const ownerId = usersRepo.insert(db, {
    email: 'owner@regym.test',
    name: 'Gym Owner',
    passwordHash: ownerHash,
    role: 'owner',
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  let staffId = null;
  if (withStaff) {
    const staffHash = await hashPassword(STAFF_PASSWORD);
    staffId = usersRepo.insert(db, {
      email: 'staff@regym.test',
      name: 'Counter Staff',
      passwordHash: staffHash,
      role: 'staff',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // serveWeb:false by default keeps API expectations independent of whether
  // web/dist exists in this checkout.
  const app = createApp({ db, config, now, logger: silentLogger, meta: { version: 'test', serveWeb } });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  /** @type {string|null} */
  let cookie = null;

  /**
   * @param {string} method
   * @param {string} path
   * @param {object} [options]
   * @param {object} [options.body]
   * @param {string|null} [options.cookie] override the ambient cookie (null = anonymous)
   * @param {Record<string,string>} [options.headers]
   * @param {boolean} [options.raw] return the raw Response
   */
  async function request(method, path, { body, cookie: cookieOverride, headers = {}, raw = false } = {}) {
    const useCookie = cookieOverride === undefined ? cookie : cookieOverride;
    /** @type {Record<string,string>} */
    const requestHeaders = { ...headers };
    if (body !== undefined) requestHeaders['content-type'] = 'application/json';
    // Default the CSRF header for mutations, but let a test override/remove it.
    if (method !== 'GET' && method !== 'HEAD' && !('x-requested-with' in requestHeaders)) {
      requestHeaders['x-requested-with'] = 'XMLHttpRequest';
    }
    if (useCookie) requestHeaders.cookie = useCookie;

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (raw) return response;

    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return {
      status: response.status,
      headers: response.headers,
      body: parsed,
      setCookies: response.headers.getSetCookie?.() ?? [],
    };
  }

  /**
   * Log in and remember the session cookie for subsequent requests.
   * @param {string} email
   * @param {string} password
   */
  async function login(email = 'owner@regym.test', password = OWNER_PASSWORD) {
    const response = await request('POST', '/api/v1/auth/login', { body: { email, password } });
    const setCookie = response.setCookies.find((value) => value.startsWith('regym_sid='));
    if (response.status === 200 && setCookie) {
      cookie = setCookie.split(';')[0];
    }
    return response;
  }

  function logoutLocal() {
    cookie = null;
  }

  return {
    dir,
    db,
    config,
    app,
    server,
    baseUrl,
    clock,
    setNow(iso) {
      clock.current = new Date(iso);
    },
    now,
    ownerId,
    staffId,
    migrations,
    seed,
    request,
    login,
    logoutLocal,
    get cookie() {
      return cookie;
    },
    setCookie(value) {
      cookie = value;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      try {
        db.close();
      } catch {
        /* already closed */
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Count rows in one table, for assertions. */
export function countRows(db, table) {
  return Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total);
}

/**
 * Shared harness for browser tests and screenshot capture.
 *
 * Starts a real server on a throwaway database, so what the browser sees is the
 * production code path: Express, migrations, real SQLite, first-party cookies.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SCREENSHOT_DIR = join(ROOT, 'docs', 'screenshots');

export const OWNER = {
  email: 'owner@regym.test',
  password: 'owner-passphrase-1',
  name: 'Saravanan Kumar',
};

export const STAFF = {
  email: 'staff@regym.test',
  password: 'staff-passphrase-1',
  name: 'Counter Staff',
};

/** Spawn a node script to completion without capturing its output. */
export function runNode(scriptRelativePath, env, args = []) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(ROOT, scriptRelativePath), ...args], {
      cwd: ROOT,
      env,
      stdio: 'ignore',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${scriptRelativePath} exited with ${code}`));
    });
  });
}

/**
 * @param {object} options
 * @param {number} options.port
 * @param {string} options.dbPath     relative to the repository root
 * @param {boolean} [options.demoData]
 */
export async function startServer({ port, dbPath, demoData = false }) {
  const absoluteDb = join(ROOT, dbPath);
  if (existsSync(absoluteDb)) rmSync(absoluteDb, { force: true });
  for (const suffix of ['-wal', '-shm']) rmSync(`${absoluteDb}${suffix}`, { force: true });
  mkdirSync(dirname(absoluteDb), { recursive: true });

  const env = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_PATH: dbPath,
    PORT: String(port),
    APP_ORIGIN: `http://127.0.0.1:${port}`,
    COOKIE_SECURE: 'false',
    LOG_LEVEL: 'warn',
    SESSION_TTL_HOURS: '168',
  };

  await runNode('server/scripts/migrate.mjs', env);

  await runNode(
    'server/scripts/create-owner.mjs',
    { ...env, REGYM_ACCOUNT_PASSWORD: OWNER.password },
    ['--email', OWNER.email, '--name', OWNER.name, '--role', 'owner'],
  );

  if (demoData) {
    await runNode('server/scripts/demo-data.mjs', env);
  }

  const server = spawn(process.execPath, [join(ROOT, 'server', 'src', 'server.js')], {
    cwd: ROOT,
    env,
    stdio: 'ignore',
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  let lastError = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/health`);
      if (response.ok) return { server, baseUrl, env, stop: () => stopServer(server) };
      lastError = new Error(`health returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }

  server.kill();
  throw new Error(`Server did not become healthy: ${lastError?.message}`);
}

function stopServer(server) {
  return new Promise((resolvePromise) => {
    if (!server || server.exitCode !== null) return resolvePromise();
    server.once('exit', () => resolvePromise());
    server.kill();
    setTimeout(() => resolvePromise(), 3000);
  });
}

/** Launch the locally installed Chrome (no browser download required). */
export async function launchBrowser() {
  const channel = process.env.E2E_CHANNEL ?? 'chrome';
  return chromium.launch({ channel, headless: true });
}

/**
 * Sign in through the UI. Returns after the dashboard has rendered.
 * @param {import('playwright').Page} page
 * @param {{email:string,password:string}} account
 * @param {string} baseUrl
 */
export async function signIn(page, account, baseUrl) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 10_000 });
}

export function ensureScreenshotDir() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

/** Hide the caret and stop animations so screenshots are stable. */
export async function stabilise(page) {
  await page.addStyleTag({
    content: '*,*::before,*::after{animation-duration:0s !important;transition:none !important;caret-color:transparent !important}',
  });
}

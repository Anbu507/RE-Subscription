/**
 * Password hashing and session-token handling.
 *
 * scrypt (memory-hard KDF) from node:crypto — no native addon to compile
 * (ADR-0009). Parameters follow OWASP: N=2^15, r=8, p=1.
 *
 * The stored string is self-describing, so parameters can be raised later and
 * old hashes upgraded lazily on next successful login:
 *
 *     scrypt$<N>$<r>$<p>$<base64 salt>$<base64 key>
 */
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const SCRYPT_DEFAULTS = Object.freeze({ N: 32768, r: 8, p: 1, keyLength: 64 });

export const MIN_PASSWORD_LENGTH = 10;

/** Obvious passwords the gym owner might pick; rejected regardless of length. */
const BLOCKLIST = new Set([
  'password',
  'password1',
  'password123',
  '12345678910',
  'qwertyuiop',
  'regym12345',
  'admin12345',
  'letmein123',
  'gym1234567',
]);

/**
 * @param {string} password
 * @param {{N?:number,r?:number,p?:number,keyLength?:number}} [params]
 * @returns {Promise<string>}
 */
export async function hashPassword(password, params = SCRYPT_DEFAULTS) {
  const { N, r, p, keyLength } = { ...SCRYPT_DEFAULTS, ...params };
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, keyLength, {
    N,
    r,
    p,
    maxmem: 256 * N * r,
  });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${Buffer.from(key).toString('base64')}`;
}

/**
 * Constant-time verification. Returns false for malformed hashes rather than throwing,
 * so a corrupted row cannot take the login endpoint down.
 * @param {string} password
 * @param {string} stored
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, stored) {
  try {
    const parts = String(stored ?? '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltB64, keyB64] = parts;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(keyB64, 'base64');
    if (expected.length === 0) return false;
    const actual = await scryptAsync(password, salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 256 * Number(N) * Number(r),
    });
    const actualBuf = Buffer.from(actual);
    if (actualBuf.length !== expected.length) return false;
    return timingSafeEqual(actualBuf, expected);
  } catch {
    return false;
  }
}

/**
 * Password policy. Deliberately about *length* and obviousness, not character classes.
 * @param {string} password
 * @param {{email?: string, name?: string}} [context]
 * @returns {string[]} human-readable problems (empty when acceptable)
 */
export function passwordProblems(password, context = {}) {
  const problems = [];
  const value = String(password ?? '');
  if (value.length < MIN_PASSWORD_LENGTH) {
    problems.push(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (value.length > 200) problems.push('Use at most 200 characters.');
  if (BLOCKLIST.has(value.toLowerCase())) problems.push('That password is too easy to guess.');
  if (context.email && value.toLowerCase() === String(context.email).toLowerCase()) {
    problems.push('The password cannot be your email address.');
  }
  if (context.name && value.toLowerCase() === String(context.name).toLowerCase()) {
    problems.push('The password cannot be your name.');
  }
  if (/^(.)\1+$/.test(value)) problems.push('That password is too easy to guess.');
  return problems;
}

/**
 * A session token is a 256-bit random string. Only its SHA-256 hash is stored,
 * so a database dump yields no replayable sessions.
 */
export function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

/** @param {string} token */
export function hashSessionToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Used to equalise timing when an unknown email is submitted, so an attacker
 * cannot enumerate accounts by response time.
 */
export const DUMMY_PASSWORD_HASH = `scrypt$16384$8$1$${Buffer.from('timing-equaliser-salt').toString('base64')}$${Buffer.alloc(64, 7).toString('base64')}`;

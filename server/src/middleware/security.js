/**
 * Transport-level hardening, hand-rolled and therefore tested (ADR-0009):
 * request ids, security headers, cookie handling, CSRF checks and a fixed-window
 * rate limiter.
 */
import { randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors.js';

/** Request correlation id, echoed to the client and included in every log line. */
export function requestId() {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.id = id;
    res.setHeader('X-Request-Id', id);
    next();
  };
}

/**
 * Security headers. The CSP allows no third-party script at all — the legacy app
 * loaded React, Babel and Tailwind from CDNs, which is a supply-chain risk we
 * deliberately removed.
 */
export function securityHeaders({ isProduction }) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // Vite injects a small inline style element in dev; Tailwind emits a stylesheet.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  return (req, res, next) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

/**
 * @param {string|undefined} header
 * @returns {Record<string,string>}
 */
export function parseCookieHeader(header) {
  /** @type {Record<string,string>} */
  const cookies = {};
  if (!header) return cookies;
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

/**
 * @param {string} name
 * @param {string} value
 * @param {object} [options]
 * @param {boolean} [options.secure]
 * @param {number} [options.maxAgeSeconds]
 * @param {string} [options.sameSite]
 * @param {string} [options.path]
 */
export function serializeCookie(name, value, { secure = false, maxAgeSeconds, sameSite = 'Lax', path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', `SameSite=${sameSite}`];
  if (secure) parts.push('Secure');
  if (typeof maxAgeSeconds === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  return parts.join('; ');
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defence for cookie-authenticated writes:
 *   1. a custom header the browser will only send cross-origin after a preflight
 *      (which we never approve), and
 *   2. if an Origin header is present it must be one of the configured origins.
 * An explicit allowlist, never "any origin" — a demo on the office Wi-Fi can list
 * both the laptop and the phone URL while still rejecting everything else.
 *
 * @param {{appOrigins?: string[], appOrigin?: string}} options
 */
export function csrfGuard({ appOrigins, appOrigin }) {
  const allowed = new Set(appOrigins ?? (appOrigin ? [appOrigin] : []));
  return (req, res, next) => {
    if (!MUTATING_METHODS.has(req.method)) return next();

    if (req.get('x-requested-with') !== 'XMLHttpRequest') {
      return next(new AppError('CSRF_FAILED', { message: 'Missing X-Requested-With header.' }));
    }

    const origin = req.get('origin');
    if (origin) {
      let originValue;
      try {
        originValue = new URL(origin).origin;
      } catch {
        originValue = origin;
      }
      if (!allowed.has(originValue)) {
        return next(new AppError('CSRF_FAILED', { message: 'Cross-origin request rejected.' }));
      }
    }
    return next();
  };
}

/**
 * Fixed-window in-memory limiter. Correct for a single-process deployment
 * (ADR-0002/0003); it would need shared storage if the app ever scales out.
 *
 * @param {object} options
 * @param {number} options.windowMs
 * @param {number} options.max
 * @param {(req: import('express').Request) => string} options.key
 * @param {() => number} [options.now]
 */
export function createRateLimiter({ windowMs, max, key, now = () => Date.now() }) {
  /** @type {Map<string, {count:number, resetAt:number}>} */
  const buckets = new Map();
  let lastSweep = now();

  return function rateLimiter(req, res, next) {
    const current = now();
    if (current - lastSweep > windowMs) {
      for (const [bucketKey, bucket] of buckets) if (bucket.resetAt <= current) buckets.delete(bucketKey);
      lastSweep = current;
    }

    const bucketKey = key(req);
    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;

    const remaining = Math.max(max - bucket.count, 0);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(Math.ceil((bucket.resetAt - current) / 1000), 1);
      res.setHeader('Retry-After', String(retryAfter));
      return next(new AppError('RATE_LIMITED', { details: { retry_after_seconds: retryAfter } }));
    }
    return next();
  };
}

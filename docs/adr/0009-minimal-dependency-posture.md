# ADR-0009 — Minimal dependency posture (Node built-ins over npm packages)

**Status:** Accepted · **Date:** 2026-11-27
**Supersedes:** the `better-sqlite3` / `argon2` / `helmet` / `pino` / `express-rate-limit` / `vitest` / `supertest`
choices in `ARCHITECTURE.md` §3, §5 and §12.

## Context

`ARCHITECTURE.md` named a dependency budget of ~10 runtime packages and 4 dev packages. Before implementing, I probed
the actual runtime: **Node 24.21**, which ships `node:sqlite` (a synchronous SQLite driver wrapping the bundled
library), `node:crypto` (scrypt, `timingSafeEqual`, `randomUUID`), `node:test`, and `fetch`.

Every npm package we add is: an install that can fail on a build machine, a supply-chain surface, an upgrade chore,
and one more thing to explain to the next maintainer. Several of the approved packages are convenience wrappers
around things the platform now provides directly.

## Decision

Use the platform where it is genuinely equivalent, and keep the dependency list to **two runtime packages**:
`express` and `zod`. Nothing else at runtime; zero dev dependencies.

| Concern | Approved earlier | Now | Why it is equivalent |
|---|---|---|---|
| SQLite driver | `better-sqlite3` | `node:sqlite` (`DatabaseSync`) | Same SQLite engine, synchronous API, precompiled — no node-gyp, no native build on the deploy host. Verified on Node 24.21 in this environment |
| Password hashing | `argon2` (argon2id) | `node:crypto` **scrypt** (N=2^15, r=8, p=1, 32-byte salt, 64-byte key) | OWASP-acceptable memory-hard KDF, no native addon, constant-time compare available. Hash format is self-describing (`scrypt$N$r$p$salt$hash`) so a future rehash-on-login upgrade is possible |
| Cookie parsing | `cookie-parser` | ~15 lines, tested | Parsing a single cookie is not worth a dependency |
| Security headers | `helmet` | ~12 explicit headers (CSP, HSTS, nosniff, frame-deny, referrer, permissions-policy) | Explicit beats a package whose defaults we would override anyway; auditable in one file |
| Rate limiting | `express-rate-limit` | ~40-line fixed-window limiter, tested | Single process (ADR-0002/0003), so in-memory state is correct |
| Logging | `pino` + `pino-http` | Small JSON logger to stdout with PII redaction | One `console.log` of a JSON object; the redaction rules are ours and must be explicit |
| Test runner | `vitest` + `supertest` | `node:test` + `node:assert` + real HTTP against an ephemeral listener | Tests the real server over a real socket — closer to production than an injected mock request object |

`express` and `zod` are kept because hand-rolling routing/middleware composition and request validation would add
far more custom code than they remove, and validation schemas are the single best defence for untrusted input.

## Consequences

* Positive: `npm install` cannot fail on a native build; deploys are fast and portable across platforms.
* Positive: supply-chain surface reduced from ~14 packages to 2 (plus transitive `express`/`zod` deps).
* Positive: no transpile, no test config file, no watch-mode tooling to keep working — `node --test` runs the suite.
* Negative: `node:sqlite` is a relatively new core module; it requires **Node ≥ 22.5** (we pin `engines.node >= 24`).
  If it ever proves insufficient, `better-sqlite3` is the documented fallback: the `db/` module is the only file
  that would change, because repositories speak SQL, not the driver API.
* Negative: hand-rolled middleware must be tested like production code — this is why rate limiting, CSRF, cookie
  parsing and security headers each get their own tests rather than being assumed.
* Negative: `node:test` lacks vitest's snapshot/UI tooling; irrelevant for an API whose assertions are explicit.
* Reversal cost: low. Each choice is isolated behind one module (`db/index.js`, `lib/password.js`,
  `middleware/*`), so swapping any of them is a single-file change plus its tests.

## Alternatives rejected

* **Keep the original 14-package budget "because it was approved"** — fidelity to a document is not a reason to carry
  native builds and supply-chain risk we can avoid at zero cost in behaviour.
* **Hand-roll HTTP entirely (no Express)** — routing, body parsing, error mapping and content negotiation are real
  work; the two-package budget is the right trade-off.
* **`node:sqlite` for reads + `better-sqlite3` for writes** — two drivers over one file is a correctness hazard.

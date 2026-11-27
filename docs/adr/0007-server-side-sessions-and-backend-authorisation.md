# ADR-0007 — Server-side sessions and backend-enforced capabilities

**Status:** Accepted · **Date:** 2026-11-27

## Context

Two kinds of people use the app: the owner and staff. Staff share a counter phone; the owner's phone may be unlocked
on a desk. The legacy app had **no authentication at all** — anyone with the URL saw every member's name and mobile
number. The requirement is "secure owner login", staff login, and a capability model where the *backend* decides,
because a hidden button is not access control.

## Decision

**Sessions, not JWTs.** Login issues a 32-byte random token; the cookie `regym_sid` is `HttpOnly; Secure;
SameSite=Lax`; the database stores only `sha256(token)`, so a database dump cannot be replayed. Sessions are
server-side rows with idle (8 h, rolling) and absolute (7 d) expiry, revocable individually and on password change.

**Two roles, explicit capabilities.** A single capability table in code maps `owner` and `staff` to named
capabilities (`members.write`, `members.archive`, `payments.void`, `reports.revenue`, `import`, `settings.write`,
`users.write`, `audit.read`, …). Every mutating route passes through `requireCapability(...)`, which is evaluated
server-side from the session user — never from a client-supplied role. `GET /auth/me` returns the capability map so
the UI hides what cannot be done, but hiding is cosmetic.

**Hardening:** password hashing with a memory-hard KDF (ADR-0009), 5 failed logins → 15-minute lockout with a
per-IP rate limit, uniform `INVALID_CREDENTIALS` message, and all credential comparisons constant-time where
applicable.

## Consequences

* Positive: revocation is immediate (logout, password change, staff leaves) — impossible with a stateless JWT held
  in `localStorage`.
* Positive: tokens are not readable by JavaScript, so XSS cannot exfiltrate a session.
* Positive: a leaked database yields no usable sessions or passwords.
* Negative: one extra indexed read per request (session lookup) — negligible at our scale.
* Negative: the app is not stateless, so horizontal scaling would require shared session storage; ADR-0003 already
  precludes that shape.
* Constraint: CSRF defence is required because cookies are sent automatically → `SameSite=Lax` + a required
  `X-Requested-With` header + an `Origin` check on every mutating request.

## Alternatives rejected

* **JWT in `localStorage`** — XSS-exfiltratable, unrevocable until expiry, and no reason for stateless tokens here.
* **HTTP Basic auth** — no lockout story, no logout, credentials on every request.
* **Client-side role checks only** — the exact failure mode this ADR exists to prevent.

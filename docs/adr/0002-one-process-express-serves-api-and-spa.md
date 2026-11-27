# ADR-0002 — One process: Express serves the API and the built SPA

**Status:** Accepted · **Date:** 2026-11-27

## Context

The approved stack is React + Vite and Node + Express. That can be deployed as (a) a static host plus an API
origin, or (b) a single Node process serving both. Choice (a) introduces cross-origin cookies, CORS configuration,
two deploy pipelines and two failure modes — all for a gym with one counter.

## Decision

One deployable unit. Express serves `/api/v1/*` and the pre-built SPA from `web/dist` on the **same origin**. TLS
terminates at Caddy in front of it. No CORS is configured, because no cross-origin request exists.

## Consequences

* Positive: session cookies are first-party (`SameSite=Lax` works without tricks), CSRF defence is simple, no CORS
  misconfiguration class of bug.
* Positive: a deploy is `git pull && build && restart` — one artefact, one rollback.
* Positive: local dev mirrors production (Vite dev server proxies `/api` to the same origin shape).
* Negative: the SPA cannot be cached on a CDN edge independently; irrelevant at this scale.
* Negative: scaling means scaling a stateful process — acceptable, because the DB is a local file (ADR-0003).
* Constraint recorded: the host **must** serve static assets with long cache headers for hashed files and
  `no-cache` for `index.html`.

## Alternatives rejected

* **Static host + separate API** — CORS, cookie domain/SameSite complexity, two deploys, two monitors.
* **Server-rendered pages instead of an SPA** — would not preserve the existing React investment.

# Deployment — public demo for the gym master

Status: **prepared and rehearsed locally; not yet live.** The remaining steps need a
platform account (see [§9 What I need from you](#9-what-i-need-from-you)).

The goal: a public HTTPS URL the gym master can open on his phone or laptop, keeping
its data when the platform restarts or redeploys the container, without the laptop
running and without a paid resource.

---

## 1. How the previous project was hosted (reference)

`D:\B-projects\03-Bus_tracking_system` (College Bus Tracker) was deployed as:

| Piece | What was used | Evidence |
|---|---|---|
| Frontend | **Cloudflare Pages / Workers static assets** | `apps/rider_app/wrangler.jsonc` (`assets.directory`, `not_found_handling: single-page-application`), Cloudflare CLI cache in `.wrangler/` |
| Backend + database | **Supabase free plan** (Postgres, Auth, RLS, `pg_cron`) | `README.md` setup steps, `supabase/schema.sql`, `packages/core/lib/supabase_config.dart` |
| Repo | GitHub `Anbu507/Bus-Dev` | `git remote -v` |
| CI/CD | none — deployed by hand with `npx wrangler deploy` | no `.github/workflows`, README "Deploy web → Upload … to Cloudflare Pages" |
| Secrets | local `env/dev.json` + `env/prod.json`, git-ignored, injected at build time with `--dart-define-from-file` | `.gitignore`, `env/example.json` |

That architecture worked because the bus app had **no server process and no local
database**: the page was static and Supabase held everything.

**Our app is different in exactly the ways that matter:** it runs an Express server
that serves the API *and* the built SPA from one origin, and its database is a
**SQLite file** using triggers, generated columns, views, partial unique indexes,
foreign keys and append-only audit tables. So "Cloudflare Pages + Supabase" does not
transfer without rewriting the data layer — which is explicitly out of bounds without
approval.

---

## 2. Platform comparison (verified against official docs, December 2026)

| Platform | Free plan | Card needed | Sleeps? | Persistent disk on free | SQLite fits? | Verdict |
|---|---|---|---|---|---|---|
| **Northflank Sandbox** | Yes — 2 services, 2 jobs, 1 addon, up to **$20/mo of resources**, always on | Yes, **for verification only** (no charge) | No | **Yes — volumes are included on Sandbox** ($0.11657/GiB/mo, inside the $20 allowance) | **Yes** — mount a volume, run Node 24 | **Recommended** |
| **Render Free** | Yes — no card for free instances | No | Yes, after 15 min idle (≈1 min cold start) | **No** — "Free web services *cannot* attach a persistent disk"; local files are lost on every deploy, restart and spin-down (["Deploy for Free"](https://render.com/docs/free)) | **No** without a paid disk | Disqualified on persistence |
| **Render free Postgres** | 1 GB, one per workspace | No | — | n/a | Would require a Postgres port of the whole data layer, **and it expires 30 days after creation** | Disqualified |
| **Koyeb** | No free tier any more (Pro from $29/mo) | — | — | Volumes are a paid feature | — | Disqualified |
| **Fly.io** | Free allowances withdrawn; pay-as-you-go | Yes | — | — | — | Disqualified |
| **Cloudflare Pages + Supabase** (the bus app's stack) | Yes | No | DB pauses when idle | n/a (Postgres) | Requires rewriting SQLite → Postgres | Not chosen: rewriting the tested schema to save a hosting decision is the wrong trade |
| **Oracle Cloud Always Free** | Yes — VM + 200 GB block storage, forever | Yes, for verification | No | Yes (block volume) | Yes | Viable fallback, but you operate the OS, TLS renewal and patching |

**Why Northflank Sandbox:** it is the only genuinely free plan that gives an
always-on container *and* a persistent volume, so the existing SQLite file is used
exactly as built — no schema port, no data loss on restart, no sleeping. The $20/mo
resource allowance is a hard ceiling, so a surprise bill is not possible; a 0.5 vCPU
service plus a 1 GiB volume lands around $12/mo of that allowance.

Trade-off: it asks for a payment method to prevent abuse. If you would rather not add
a card anywhere, Oracle's Always Free VM is the alternative, at the cost of managing a
server.

---

## 3. Architecture

```
                 HTTPS
  phone / laptop ──────────►  Northflank service (single container, always on)
                                   │
                                   ├─ Express API        /api/v1/*
                                   ├─ Static React SPA   /
                                   └─ SQLite            /data/regym.db  ← persistent volume
```

- **One service, not two.** The server already serves `web/dist`, so the SPA and the
  API share an origin: no CORS, no second host, and the `SameSite=Lax` session cookie
  keeps working.
- **One container image**, built from the repo's `Dockerfile` (`node:24-bookworm-slim`;
  Node 24 is required for the built-in `node:sqlite`).
- **Boot order** (`deploy/entrypoint.sh`): migrate → (demo only) create demo accounts
  and seed synthetic data **once** → start the server. The server itself also applies
  migrations and seeds reference data, so a restart can never run on a stale schema.
- **Region**: pick the closest available (Singapore / Mumbai if offered). The data is
  tiny; latency is dominated by the ~400 KB SPA load, which is cached.

---

## 4. Files added for deployment

| File | Purpose |
|---|---|
| `Dockerfile` | Two-stage build: Vite builds the SPA, then a slim Node 24 runtime serves it. Non-root-friendly, `HEALTHCHECK` on `/api/v1/health`, `VOLUME /data` |
| `.dockerignore` | Keeps `.git`, `var/`, `.env`, tests and screenshots out of the image |
| `deploy/entrypoint.sh` | Migrate → seed once → start; warns loudly if `/data` is not a mounted volume |
| `deploy/reset-demo.sh` | Deletes the demo DB and reseeds it (job only, refuses unless `DEMO_MODE=true`) |
| `server/scripts/demo-accounts.mjs` | Creates/refreshes the owner and staff demo accounts from environment variables; clears lockouts; never prints a password |
| `server/scripts/demo-data.mjs` | Now allows `NODE_ENV=production` **only** with `DEMO_MODE=true`; still idempotent |
| `docker-compose.yml` | Rehearse the exact same image locally |
| `.env.example` | Documents every variable, including the deployment contract |

No business logic changed. The only behavioural edits are the two demo guards above.

---

## 5. Environment variables

| Variable | Required | Value for the demo | Notes |
|---|---|---|---|
| `NODE_ENV` | yes | `production` | Enables strict config checks and Secure cookies |
| `APP_ORIGIN` | yes | `https://<your-service-url>` | **Exact** public URL, no trailing slash. Must be `https://` or the server refuses to boot. Also the CSRF allowlist |
| `DATABASE_PATH` | yes | `/data/regym.db` | Must be on the mounted volume |
| `PORT` | yes | `3000` | Must match the service's exposed port |
| `COOKIE_SECURE` | no | `true` | Defaults to true in production; keep it |
| `LOG_LEVEL` | no | `info` | `debug` is noisy |
| `SESSION_TTL_HOURS` | no | `168` | 7 days |
| `DEMO_MODE` | demo only | `true` | Enables one-time seeding + demo accounts. Leave unset anywhere real |
| `DEMO_OWNER_EMAIL` | demo | `owner@regym.local` | Change if you prefer |
| `DEMO_OWNER_PASSWORD` | demo | *your choice, ≥10 chars* | Set in the platform UI, never in git |
| `DEMO_OWNER_NAME` | demo | `Saravanan Kumar` | |
| `DEMO_STAFF_EMAIL` | demo | `staff@regym.local` | |
| `DEMO_STAFF_PASSWORD` | demo | *your choice, ≥10 chars* | |
| `DEMO_STAFF_NAME` | demo | `Priya (counter staff)` | |

The password policy is length-based (≥10 characters) plus a blocklist of obvious
choices; the script refuses to start with a weak one rather than silently accepting it.

---

## 6. Deploying on Northflank (≈15 minutes)

1. **Account**: sign up at <https://app.northflank.com/signup>, then add a payment
   method under *Billing* (verification only — the Sandbox plan has a $20 resource
   cap, so nothing can be charged).
2. **Push the branch**: the code must be on GitHub. On this machine:
   ```bash
   git push -u origin deploy/public-demo
   ```
   (The deployment branch already exists locally with the Dockerfile and scripts.)
3. **Project**: *Create project* → name `regym-demo`, region closest to you.
4. **Service**: *Create service* → **Build from repository** → connect GitHub →
   pick `sparkin2025-MS/…` / `-RE-GYM-Membership-Manager` → branch `deploy/public-demo`.
5. **Build**: type **Dockerfile**, path `Dockerfile`, build context `/`.
6. **Ports**: add port `3000`, protocol **HTTP**, name `http`, and make it **public**.
   Health check: type **HTTP**, path `/api/v1/health`, port `3000`.
7. **Volume**: add a volume `regym-data`, size **1 GiB**, mount path **`/data`**.
   This is the only thing that makes the database survive; without it the app still
   runs but forgets everything on redeploy, and the entrypoint says so in the logs.
8. **Environment**: add every variable from the table in §5, with `APP_ORIGIN` set to
   the URL Northflank shows for the service (copy it from the *Ports* panel — it is
   usually `https://<service>-<project>.<region>.northflank.app`).
9. **Deploy**. First build takes a few minutes (pnpm install + Vite build).
10. **Check**: open the URL → the login page appears. Sign in as the owner.

If the build fails with `pnpm install`, the lockfile and `pnpm-workspace.yaml` are the
usual suspects; the build log names the exact step.

---

## 7. Verifying the deployment

```bash
BASE=https://your-service-url

curl -s $BASE/api/v1/health          # {"status":"ok","db":"ok","schema_version":1,...}

# login (note the CSRF header; the origin must be the public one)
curl -s -c jar -X POST $BASE/api/v1/auth/login \
  -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' \
  -H "Origin: $BASE" \
  -d '{"email":"owner@regym.local","password":"…"}'

curl -s -b jar -H "Origin: $BASE" $BASE/api/v1/dashboard/summary | head -c 300
curl -s -b jar -H "Origin: $BASE" "$BASE/api/v1/gate/lookup?q=7003"      # expiring
curl -s -b jar -H "Origin: $BASE" "$BASE/api/v1/exports/payments.csv" -o payments.csv
```

Then, in a browser, the checklist in §10. **Restart the service** once (Northflank →
*Restart*) and confirm the members are still there; that is the persistence test.

---

## 8. Operations

### Backups
The database is a single file on the volume. Two options:

- **Platform snapshot**: Northflank includes database backups & restores on all plans;
  you can also snapshot the volume.
- **Application backup** (consistent, verified). Run as a one-off job on the same
  volume:
  ```bash
  node server/scripts/backup.mjs --out /data/backups --keep 7
  ```
  It writes a timestamped snapshot plus a verification report, and exits non-zero if
  verification fails.

### Reset the demo data
Run as a one-off job (same volume, same env):
```bash
sh deploy/reset-demo.sh
```
Then restart the service. It deletes the database, re-migrates, recreates the demo
accounts and reseeds. Everything a visitor changed during the demo disappears.

### Redeploy future changes
```bash
git checkout deploy/public-demo
git merge main            # or commit directly on the branch
git push
```
Northflank rebuilds on push if continuous deployment is enabled; otherwise press
*Redeploy*. Migrations run automatically at boot.

### Rollback
Northflank keeps previous builds: *Service → Builds → Deploy* on the earlier build.
Data is untouched by a rollback **only if the older build is migration-compatible** —
a rollback across a schema change needs the matching backup restored. For this demo,
restoring `regym.db` from a snapshot is always safe.

---

## 9. What I need from you

Everything that can be done without an account is done and rehearsed. To make the URL
live:

1. **Choose the platform.** I recommend Northflank Sandbox. If you will not add a card
   anywhere, say so and we use Oracle Cloud Always Free instead (free forever, but a
   server to look after).
2. **Push the branch to GitHub** (or approve me running one `git push`, which the
   sandbox blocks because it needs TLS credentials outside the sandbox).
3. **Create the service** following §6 — or give me a Northflank API token and I will
   create it through their API. Either way, the passwords are yours to set; do not send
   them to me.

I have deliberately **not** created any account, added a card, or pushed to a remote.

---

## 10. Verification checklist (to run once the URL exists)

| # | Check | Expected |
|---|---|---|
| 1 | Open the URL | Login page, HTTPS padlock, no console errors |
| 2 | Owner login | Dashboard with 17 members (19 including archived) |
| 3 | Staff login | Same dashboard, no archive/void/discount affordances |
| 4 | Member search | Finds by ID, name, mobile |
| 5 | Gate `7001` / `7003` / `7005` | green 10 days · orange 2 days · red expired 45 days |
| 6 | Register a member | Receipt appears, WhatsApp link built |
| 7 | Member profile | Periods + receipts, billed/paid/outstanding |
| 8 | Archive + restore | Works, record kept |
| 9 | Reports (owner) | Collected ₹1,100, sold ₹1,100, outstanding ₹1,000 |
| 10 | Reports (staff) | "Reports are owner-only", no figures |
| 11 | CSV export | Downloads, opens in Excel with correct ₹ |
| 12 | Session persistence | Reload keeps you signed in; cookie is Secure/HttpOnly |
| 13 | Database persistence | Platform restart → members still there |
| 14 | Mobile | 390 px viewport: no sideways scroll, menu button works |
| 15 | Automated tests | `node --test --server/test/*.test.js` → 150 pass; `node web/e2e/acceptance.mjs` → 24 pass |

---

## 11. Free-plan limitations you should know

1. **Single instance.** SQLite is a single-writer file; the service must not scale to
   replicas. Northflank Sandbox is one instance anyway.
2. **$20/mo resource ceiling.** Comfortable here (≈$12), but a service sized too
   large would stop rather than bill.
3. **Sleeping**: Northflank Sandbox is always-on ("no sleeping"), unlike Render's
   free services.
4. **No custom domain** on the sandbox plan (the generated `*.northflank.app` URL with
   managed TLS is enough for a demo).
5. **Not production.** This deployment is a demo: synthetic records only,
   `DEMO_MODE=true`, one owner and one staff account, and the reset script is one click
   away. The real register must never be pointed at this instance.
6. **Node 24 only.** The image pins it; a platform-level runtime choice of Node 20/22
   would break `node:sqlite`, so the Dockerfile — not buildpacks — is used deliberately.

---

## 12. Troubleshooting: the first failed build

**What actually failed.** The GitHub remote is `Anbu507/RE-Subscription` and it has a
single branch, `deploy/public-demo` (it is also the default branch). The first build
therefore had a Dockerfile to read — commit `a89f6af`, the original image.

**Why that image could not build.** It bootstrapped pnpm through corepack:

```dockerfile
RUN corepack enable
RUN pnpm install --frozen-lockfile
```

`package.json` has **no `packageManager` field**, so corepack is free to activate any
pnpm it likes — not necessarily the version that wrote `pnpm-lock.yaml` (v9 format).
And pnpm 10/11 **do not run dependency build scripts unless they are approved**
(`onlyBuiltDependencies` / `allowBuilds`). esbuild is the dependency that needs one,
and Vite cannot build without esbuild, so the install step fails with
`ERR_PNPM_IGNORED_BUILDS` — or the later `pnpm run build` fails because the esbuild
binary was never placed.

**The fix (commit `7bfffa3`).** The image installs with **npm**, which needs no
bootstrap, has no build-script approval step, and is present in the Node 24 base image:

```dockerfile
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY web ./web
WORKDIR /app/web
RUN npm install --no-audit --no-fund && npm run build
```

The server's runtime dependencies are only `express` and `zod`; the SPA toolchain
installs under `web/` and never enters the final image. Nothing in the application
changed; the local pnpm workflow is untouched.

**Confirming it in the log.** If a rebuild fails again, the failing line is what
matters — send that line, not the whole log. The shapes to look for:

| Log line contains | Meaning | Action |
|---|---|---|
| `ERR_PNPM_IGNORED_BUILDS`, `corepack`, `pnpm: not found` | old image is being built | the service is pinned to an old commit — redeploy branch head `7bfffa3` |
| `Unable to resolve Dockerfile` / `no such file` | build context wrong | set Dockerfile path `Dockerfile`, context `/` |
| `npm ERR!` with `EAI_AGAIN` / `ETIMEDOUT` | builder had no egress | retry the build |
| `Cannot find module 'vite'` | `npm install` skipped dev deps in `web/` | check `NODE_ENV` is not `production` during build |
| build OK, container exits 1 | runtime config | logs will show `config.js` error such as `APP_ORIGIN must use https://` |

**Triggering a rebuild.** Northflank rebuilds on push if continuous deployment is on;
otherwise *Service → Builds → Build now* (or *Redeploy*). The build log is a live
stream in the same panel.

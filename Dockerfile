# syntax=docker/dockerfile:1
#
# Production image for the RE GYM membership manager.
#
# One container serves everything: the Express API and the built React SPA, from the
# same origin. That keeps the deployment to a single service, removes CORS entirely,
# and lets the session cookie stay SameSite=Lax.
#
# Node 24 is a hard requirement: the database layer uses the built-in `node:sqlite`
# module, which older releases do not provide.
#
# Why npm and not pnpm here:
#   The repository's local workflow uses pnpm (workspace + lockfile), but the image
#   deliberately installs with npm. Bootstrapping pnpm would go through corepack with
#   no `packageManager` field, so the version chosen at build time is not necessarily
#   the one that wrote the lockfile — and pnpm >= 10 refuses to run dependency build
#   scripts unless they are approved, which turns esbuild (Vite's bundler) into a
#   build failure. npm has neither problem and needs no bootstrap.
#   The server's only runtime dependencies are express and zod; the SPA toolchain
#   lives in web/ and never enters the final image.
#
#   docker build -t regym .
#   docker run -p 3000:3000 -v regym-data:/data \
#     -e NODE_ENV=production -e COOKIE_SECURE=true \
#     -e APP_ORIGIN=https://your-host.example \
#     -e DATABASE_PATH=/data/regym.db -e DEMO_MODE=true \
#     -e DEMO_OWNER_PASSWORD=... -e DEMO_STAFF_PASSWORD=... regym

# --- build the SPA -------------------------------------------------------------
FROM node:24-bookworm-slim AS build

WORKDIR /app

# Playwright is a development dependency of the SPA (browser tests only). Its install
# script would otherwise download ~150 MB of browsers into the build, which is slow,
# pointless here, and a good way to hit a builder timeout.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PLAYWRIGHT_SKIP_BROWSER_GC=1

# Root dependencies first: a layer that only changes when package.json does.
COPY package.json ./
RUN npm install --no-audit --no-fund

# The SPA and its toolchain (Vite, Tailwind, React).
COPY web ./web
WORKDIR /app/web
RUN npm install --no-audit --no-fund
RUN npm run build

# --- runtime -------------------------------------------------------------------
FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/regym.db \
    LOG_LEVEL=info

# Only what the server needs at run time: its two dependencies, the server code, and
# the built SPA. web/node_modules and the build toolchain stay behind.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/dist ./web/dist
COPY package.json ./
COPY server ./server
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod +x /usr/local/bin/entrypoint.sh \
 && mkdir -p /data

# The database lives on a mounted volume. Without one the container still runs but
# loses its data on restart — the entrypoint logs a warning in that case.
VOLUME ["/data"]

EXPOSE 3000

# Unauthenticated, cheap, and 503 when the database is unreadable.
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

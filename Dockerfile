# syntax=docker/dockerfile:1
#
# Production image for the RE GYM membership manager.
#
# One container serves everything: the Express API and the built React SPA, from
# the same origin. That is deliberate — it keeps the deployment to a single service,
# removes CORS entirely, and lets the session cookie stay SameSite=Lax.
#
# Node 24 is a hard requirement: the database layer uses the built-in `node:sqlite`
# module, which is not usable on older releases.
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
ENV CI=true

# Corepack pins pnpm to the version that wrote the lockfile (v9 format).
RUN corepack enable

# Copy only the manifests first so dependency installation is a cacheable layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/

RUN pnpm install --frozen-lockfile

COPY web ./web

# Vite writes web/dist; the server serves it when it exists.
RUN pnpm run build


# --- runtime -------------------------------------------------------------------
FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/regym.db \
    LOG_LEVEL=info

# Runtime needs the hoisted node_modules (pnpm nodeLinker=hoisted), the server, and
# the built SPA. The build toolchain is not carried into the final image.
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY web/dist ./web/dist
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod +x /usr/local/bin/entrypoint.sh \
 && mkdir -p /data

# The database lives on a mounted volume. Without one, the container still works but
# loses its data on restart — the entrypoint logs a warning in that case.
VOLUME ["/data"]

EXPOSE 3000

# Compose/Platform health checks can use the same endpoint; it is unauthenticated,
# cheap, and returns 503 when the database is unreadable.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

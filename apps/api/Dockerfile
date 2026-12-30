# syntax=docker/dockerfile:1
# API image: Fastify on Node 24 + Playwright's Chromium headless shell (document PDFs).
# Build from the repo root:  docker build -f apps/api/Dockerfile -t small_erp-api .

ARG NODE_IMAGE=node:24.22.3-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/site/package.json apps/site/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# --ignore-scripts: the root `prepare` script needs git, and no API dependency needs a build step.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter "@erp/api..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter "@erp/api..." run build
# Production dependencies only, with @erp/shared copied in (its dist/). dist/ and drizzle/ are
# copied explicitly so the image never depends on what `deploy` packs.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @erp/api deploy --prod --ignore-scripts /prod/api \
    && rm -rf /prod/api/dist /prod/api/drizzle /prod/api/src /prod/api/.env* \
    && cp -r apps/api/dist apps/api/drizzle /prod/api/

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Chromium headless shell + its Linux libraries, at the exact Playwright version the API uses,
# plus Noto fonts for Indian scripts and the rupee sign in PDFs.
COPY apps/api/package.json /tmp/api-package.json
RUN PLAYWRIGHT_VERSION="$(node -p "require('/tmp/api-package.json').dependencies.playwright")" \
    && npx --yes "playwright@${PLAYWRIGHT_VERSION}" install --with-deps --only-shell chromium \
    && apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-core \
    && rm -rf /var/lib/apt/lists/* /root/.npm /tmp/api-package.json

WORKDIR /app
COPY --from=build --chown=node:node /prod/api ./
# Uploaded files (FILE_STORAGE_DIR). A named volume mounted here inherits this owner.
RUN mkdir -p /data/files && chown node:node /data/files

USER node
ENV HOST=0.0.0.0 \
    PORT=3000 \
    FILE_STORAGE_DIR=/data/files
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Migrations: `node dist/db/migrate.js` (the `migrate` service in docker-compose.prod.yml).
CMD ["node", "dist/server.js"]

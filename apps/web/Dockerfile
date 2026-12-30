# syntax=docker/dockerfile:1
# Web image: the app (Vite build) and the public website (Astro build) served by Nginx, which also
# proxies /api to the `api` service.
# Build from the repo root:  docker build -f apps/web/Dockerfile -t small_erp-web .

FROM node:24.22.3-bookworm-slim AS build
ENV PNPM_HOME=/pnpm \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    ASTRO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/site/package.json apps/site/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# --ignore-scripts: the root `prepare` script needs git, and the web build needs no install step.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter "@erp/web..." --filter "@erp/site..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
COPY apps/site apps/site
RUN pnpm --filter @erp/web run build && pnpm --filter @erp/site run build

FROM nginx:1.30.9-alpine AS runtime
# Runs as the image's `nginx` user: pid and temp files live in /tmp, it listens on 8080.
COPY apps/web/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
COPY --from=build /repo/apps/site/dist /usr/share/nginx/site
USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]

CMD ["nginx", "-g", "daemon off;"]

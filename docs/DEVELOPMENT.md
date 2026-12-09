# Development — Small ERP

How to run and check the project on your machine. **What** we build is in [`README.md`](../README.md); the tools are in [`TECH-STACK.md`](TECH-STACK.md).

## Needs

- **Node 24** (see `.nvmrc`)
- **pnpm** through corepack: `corepack pnpm …`. If `corepack enable` can't write to Program Files on Windows, call it as `corepack pnpm` (or add a `pnpm.cmd` shim containing `corepack pnpm %*` to a folder on your PATH).
- **Docker Desktop**, for the local Postgres and Redis

## First time

```bash
corepack pnpm install        # also turns on the pre-push check (.githooks)
corepack pnpm dev            # creates apps/api/.env, starts Postgres + Redis, runs API + web
corepack pnpm --filter @erp/api db:migrate   # in a second terminal: apply database migrations
```

| What | Where |
|---|---|
| Web app | http://localhost:5174 |
| API | http://localhost:3001/api/health (also http://localhost:5174/api/health through the web dev server) |
| Postgres | `127.0.0.1:5433`, database / user `small_erp` (password in `apps/api/.env`) |
| Redis | `127.0.0.1:6380` |

These ports don't clash with NestingWebApp (5173, 3000, 5432, 6379), so both can run at the same time.

## Everyday commands

| Command | Does |
|---|---|
| `corepack pnpm dev` | Docker services + API + web |
| `corepack pnpm dev:no-docker` | API + web (Postgres and Redis already running) |
| `corepack pnpm dev:web` | web only |
| `corepack pnpm check` | **lint, format check, type-check, tests, build**: the same gate the pre-push hook runs |
| `corepack pnpm test` | all tests |
| `corepack pnpm format` | format every file with Prettier |
| `corepack pnpm --filter @erp/api db:generate` | write a migration from `src/db/schema` changes |
| `corepack pnpm --filter @erp/api db:migrate` | apply migrations |

## Adding a shadcn component

```bash
cd apps/web
corepack pnpm dlx shadcn@latest add <component>
```

It lands in `src/components/ui/` (aliases in `components.json`). Don't hand-edit generated components.

## Stopping the database

```bash
docker compose --env-file apps/api/.env -f infra/docker-compose.dev.yml down     # keeps data
```

Never add `-v`: it deletes the database volume.

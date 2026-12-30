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

| What     | Where                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------- |
| Web app  | http://localhost:5174                                                                               |
| API      | http://localhost:3001/api/health (also http://localhost:5174/api/health through the web dev server) |
| Postgres | `127.0.0.1:5433`, database / user `small_erp` (password in `apps/api/.env`)                         |
| Redis    | `127.0.0.1:6380`                                                                                    |

These ports don't clash with NestingWebApp (5173, 3000, 5432, 6379), so both can run at the same time.

## Everyday commands

| Command                                                                 | Does                                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `corepack pnpm dev`                                                     | Docker services + API + web + worker                                                   |
| `corepack pnpm dev:no-docker`                                           | API + web + worker (Postgres and Redis already running)                                |
| `corepack pnpm dev:web`                                                 | web only                                                                               |
| `corepack pnpm --filter @erp/site dev`                                  | public website only, on http://localhost:5175 (Log in / Start free work only once deployed next to the app) |
| `corepack pnpm --filter @erp/api worker`                                | background worker only                                                                 |
| `corepack pnpm check`                                                   | **lint, format check, type-check, tests, build**: the same gate the pre-push hook runs |
| `corepack pnpm test`                                                    | all tests                                                                              |
| `corepack pnpm format`                                                  | format every file with Prettier                                                        |
| `corepack pnpm --filter @erp/api db:generate`                           | write a migration from `src/db/schema` changes                                         |
| `corepack pnpm --filter @erp/api db:migrate`                            | apply migrations                                                                       |
| `corepack pnpm --filter @erp/api admin:reset-password <email>`          | give a user a temporary password (see below)                                           |
| `corepack pnpm --filter @erp/api platform:create-user <email> "<name>"` | create a Cipherverse team (master admin) login (see below)                             |

## Background worker

`apps/api/src/jobs/worker.ts` is its own process. It needs Postgres (migrated) and Redis. It listens on no port.

| Job                                    | When                                         |
| -------------------------------------- | -------------------------------------------- |
| Send billing emails                    | every minute                                 |
| Send invoice and payment reminder emails (customers) | every minute |
| Send low-stock emails (Admins) | every minute |
| Low-stock check (new low items, or still low after 5 days) | daily at 09:00 India time, and at start when it is later than 09:00 |
| Try failed Razorpay events again       | every 15 minutes                             |
| Trial reminders (trial days 7, 11, 13) | daily at 09:00 India time, and once at start |
| Delete old sign-ups, password resets   | daily                                        |

Emails wait in the `billing_emails`, `invoice_emails` and `low_stock_emails` tables until they are sent. While email settings are not saved they stay `PENDING`.

Every email sent for an organization adds one row to `email_usage` (organization, user, kind, time). The admin panel shows the counts on the organization page. A new kind of email must be counted too: call `recordSentEmail` (`core/email/email-usage.ts`) where it is marked as sent.

## OTP without email

In development, when no email settings are saved, the OTP of a sign-up or a forgotten password is written to the API log. This never happens in production.

## Razorpay (test mode)

Online payment is off until all three `RAZORPAY_*` values are in `apps/api/.env`.

1. In the Razorpay dashboard, switch to **Test mode** and create API keys. Put them in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
2. Razorpay cannot reach your machine directly. Start a tunnel (any tunnel tool) to the API port 3001.
3. Add a webhook in the dashboard: `https://<tunnel-host>/api/webhooks/razorpay`, with the events listed in `apps/api/.env.example`. Put its secret in `RAZORPAY_WEBHOOK_SECRET`.
4. In the Cipherverse panel, save the billing settings (the seller's GST details). Without them no payment is taken.

Only the webhook activates a subscription, so without the tunnel a test payment stays "confirming".

## Tests and the test database

API tests that need PostgreSQL use their own database, **`small_erp_test`**, on the same local server (`127.0.0.1:5433`). They never touch the dev database `small_erp`.

- **Created for you:** the first test run creates `small_erp_test` (the dev user from `apps/api/.env` owns the local server). Nothing to do by hand.
- **Wiped every run:** each test file locks the database, drops its tables and applies every migration again, so tests always start from an empty, current schema.
- **Where the URL comes from:** `TEST_DATABASE_URL` if set, else `DATABASE_URL` (from the environment or `apps/api/.env`) with the database name changed to `small_erp_test`. A name that does not end in `_test` is refused.
- **No database configured** (no `apps/api/.env` and no `DATABASE_URL`): those tests are skipped. With `apps/api/.env` present, Postgres must be running (`corepack pnpm dev` starts it), or the tests fail.
- **Redis:** the login-lockout test uses logical database 15 of the dev Redis (`127.0.0.1:6380/15`, or `TEST_REDIS_URL`) and is skipped when Redis is not running.
- **Chromium (PDF printing):** the PDF engine test (`core/pdf/pdf-renderer.test.ts`) needs Playwright's Chromium headless shell and is skipped with a warning without it. The print route tests use a fake renderer and always run.

## PDF printing (Chromium)

Document PDFs (PO now; invoice and challan later) are rendered by headless Chromium through Playwright, inside the API process (`apps/api/src/core/pdf/`). Install the browser once per machine (it goes to the user's Playwright cache, not the repo):

```bash
corepack pnpm --filter @erp/api exec playwright install chromium --only-shell
```

The browser starts on the first print, not with the API. `PDF_CONCURRENCY` (default 2) caps the pages rendering at once; more prints wait briefly, then get 503. The production API image needs the same browser and its Linux libraries (`playwright install --with-deps chromium --only-shell`) plus a font with Indian scripts (e.g. `fonts-noto`).

Helpers: `apps/api/src/db/testing/test-database.ts` (`acquireTestDatabase()` in `beforeAll`, `release()` in `afterAll`), `apps/api/src/core/auth/test-support.ts` (signed-in test browsers) and `apps/api/src/modules/settings/users/test-support.ts` (`signUpAdmin()`, `signInWithRole(app, admin, 'Staff')`).

## Database roles and Row-Level Security

Migration `0001` creates a cluster-wide role **`small_erp_app`** (no login, no superuser, no
BYPASSRLS) and makes the migrating user a member. Every company-data transaction switches to it
(`core/tenant/with-tenant.ts`), so the RLS policies apply even though the API connects as the
database owner. The user that runs `db:migrate` therefore needs `CREATEROLE` (the local Docker user
is a superuser, so nothing to do in dev). The role is shared by `small_erp` and `small_erp_test`
on the same server.

The audit trail (`audit_log`) is write-only: a trigger refuses UPDATE, DELETE and TRUNCATE for
everyone, the owner included. Wiping a database means dropping the schema (as the tests do).

## Forgotten password

Users reset it themselves: **Forgot password?** on the login page emails them a 6-digit code (`password_reset_requests`). The page never says whether an email has an account, so when no code arrives check the API log and that the user is active and the organization is not suspended.

For a user who can't read their email, a company admin resets the password in Settings, Users. For an admin, the platform owner runs on the server:

```bash
corepack pnpm --filter @erp/api admin:reset-password user@example.com
```

It prints a random temporary password **once**. Give it to the user privately. All their sessions end, and after logging in with it they can only change their password until they do. An unknown email prints an error and exits with code 1.

## Platform (master admin) users

The Cipherverse team logs in separately from organizations (`/api/platform/auth/login`, its own
users and cookie). There is no sign-up. Create the first one on the server:

```bash
corepack pnpm --filter @erp/api platform:create-user person@cipherverse.in "Person Name"
```

It prints a random temporary password **once**; the person must change it at their first platform
login. An email that is already a platform user prints an error and exits with code 1. Add and manage
everyone else in the panel, under Team.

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

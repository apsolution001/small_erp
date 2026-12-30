# Folder Structure — Small ERP

This file is the authority on where files go. If you had to think about where a file belongs, the answer goes here.

## Golden rules

- **Organize by feature, never by file type.** Everything one feature needs sits together.
- **One purpose per file, and the name says it.** Most files are 200–400 lines, with **800 as the hard max**. Functions stay under 50 lines.
- **Shared code lives one level above the code that uses it, no higher.** If only one feature uses it, it stays inside that feature.
- **Work in layer order:** `db schema → shared (Zod) → api → web → tests`. Dependencies point one way only.

## Layout

```
small_erp/
├─ apps/
│  ├─ api/                         Fastify API
│  │  ├─ drizzle/                  SQL migrations from drizzle-kit (never hand-edit)
│  │  ├─ src/
│  │  │  ├─ app.ts                 builds the Fastify app (plugins + routes), used by server and tests
│  │  │  ├─ server.ts              starts the app, graceful shutdown
│  │  │  ├─ core/                  used by every module, one clear file per purpose
│  │  │  │  ├─ config/env.ts        environment variables, validated at startup
│  │  │  │  ├─ http/               errors (+ DB error translation), validation, security, origin check, rate limit, request id + logs
│  │  │  │  ├─ health/             GET /api/health
│  │  │  │  ├─ files/              uploaded pictures (company logo, item photo), one set of rules for all
│  │  │  │  │  ├─ image-type.ts          PNG / JPEG / WebP by the file's first bytes, 1 MB
│  │  │  │  │  ├─ file-storage.ts        app.fileStorageDir (FILE_STORAGE_DIR), fileStorageOf(request)
│  │  │  │  │  ├─ image-store.ts         imageStore({ prefix }): <root>/<companyId>/<prefix>-<hex>.<ext>, safe replace
│  │  │  │  │  └─ image-upload.ts        multipart reading (one file field → field errors), sendImage (safe headers)
│  │  │  │  ├─ auth/               login system (Better Auth sessions + our flows)
│  │  │  │  │  ├─ better-auth.ts         Better Auth instance, session lifetime, server-only session endpoints
│  │  │  │  │  ├─ auth.plugin.ts         request.auth, app.resolveSession, app.betterAuth, app.loginThrottle
│  │  │  │  │  ├─ guard.ts               requireAuth(): the typed request.auth (access is enforced by permissions/)
│  │  │  │  │  ├─ auth.routes.ts         /api/auth/signup, login, logout, session, change-password
│  │  │  │  │  ├─ auth.service.ts        sign-up, login, logout, change-password flows + their audit rows
│  │  │  │  │  ├─ password-reset.*.ts    forgotten password by emailed code: routes, service, repo, email
│  │  │  │  │  ├─ session-activity.ts  last use of a session (at most one write a minute), for "online now"
│  │  │  │  │  ├─ organization-setup.ts  creates a company + subscription + roles + prefixes + first Admin (sign-up, platform create)
│  │  │  │  │  ├─ auth.repo.ts           user, company, credential and session-subject queries
│  │  │  │  │  ├─ auth-context.ts        AuthContext ({ user, company, role, permissions }) + SessionResponse mapping
│  │  │  │  │  ├─ session-resolver.ts    session cookie → AuthContext (once per request)
│  │  │  │  │  ├─ sessions.ts            one device at a time: end older / other / all sessions (audited)
│  │  │  │  │  ├─ login-throttle.ts      per-email lockout (Redis, memory fallback)
│  │  │  │  │  ├─ password.ts            hash / verify (Better Auth format), temporary passwords
│  │  │  │  │  ├─ admin-password-reset.ts  logic of the admin:reset-password script
│  │  │  │  │  ├─ http.ts                Fastify ↔ Better Auth headers and cookies
│  │  │  │  │  ├─ test-support.ts        Browser (cookie jar) + signUpCompany() for tests
│  │  │  │  │  └─ *.test.ts
│  │  │  │  ├─ permissions/        access.plugin.ts (default-deny `config.access`, the ONE access hook), default-roles.ts
│  │  │  │  ├─ tenant/             with-tenant.ts (transaction + app.company_id + RLS role), request-scope.ts (scopeOf, ServiceContext)
│  │  │  │  ├─ audit/              audit.ts: writeAudit (same transaction), changedFields, secret stripping
│  │  │  │  ├─ list/               list-page.ts (search / status / sort / paging / all rows), options.ts (dropdowns)
│  │  │  │  ├─ masters/            next-code.ts (CUST-0001 …), active-reference.ts (inactive / other-company refs), item-unit-lock.ts (document saves lock items + units)
│  │  │  │  ├─ export/             xlsx.ts (Excel export: every list / report download, never CSV), test-support.ts (reads an .xlsx back in tests)
│  │  │  │  ├─ pdf/                document printing (headless Chromium via Playwright)
│  │  │  │  │  ├─ pdf-renderer.ts        HTML → PDF: one shared browser, a context per print, JS + network off, slots + timeout
│  │  │  │  │  ├─ pdf.plugin.ts          `app.pdf` (injectable like db / redis) + sendPdf()
│  │  │  │  │  ├─ printable-document.ts  THE shape every printed document is mapped into
│  │  │  │  │  ├─ templates/             tax-document.template.ts (the shared A4 layout) + document.css.ts
│  │  │  │  │  ├─ html.ts                auto-escaping html`` builder; print-format.ts; amount-in-words.ts; render-slots.ts
│  │  │  │  │  └─ *.test.ts
│  │  │  │  ├─ excel/              xlsx-guard.ts + worksheet-scan.ts (magic bytes, ZIP-bomb and parser-bomb caps), sheet-reader.ts (rows as text by header), template.ts (template + dropdowns), cell-text.ts, sheet-columns.ts
│  │  │  │  ├─ email/              outgoing email: SMTP via nodemailer (smtp.ts), settings-driven sender (settings-email-sender.ts), settings row queries (email-settings.repo.ts), `app.email` + `app.settingsSecrets` plugin, provider-neutral types (email.ts)
│  │  │  │  ├─ crypto/             secret-box.ts: AES-256-GCM for secrets stored in settings tables
│  │  │  │  ├─ import/             Excel import pipeline: importer.ts (what a target provides), import.service.ts (preview / all-or-nothing import + audit), import.routes.ts (template / preview / import per target), master-rows.ts, company-lookups.ts, row-checks.ts, batches.ts
│  │  │  │  ├─ platform/           Cipherverse team (master admin) login, apart from organization users: own tables + cookie
│  │  │  │  │  ├─ platform-auth.plugin.ts  request.platformAuth, app.resolvePlatformSession, app.platformCookie (+ design note)
│  │  │  │  │  ├─ platform-guard.ts        checkPlatformAccess (access hook), requirePlatformUser(request)
│  │  │  │  │  ├─ platform-auth.routes.ts  /api/platform/auth/login, logout, me, change-password
│  │  │  │  │  ├─ platform-auth.service.ts login (lockout, equal timing), logout, change password + audit rows
│  │  │  │  │  ├─ platform-auth.repo.ts    platform users and sessions queries
│  │  │  │  │  ├─ platform-session.ts      token (only its SHA-256 stored), cookie on Path=/api/platform
│  │  │  │  │  ├─ platform-auth-context.ts PlatformAuthContext + PlatformSessionResponse mapping
│  │  │  │  │  ├─ platform-audit.ts        writePlatformAudit (platform_audit_log, write-only)
│  │  │  │  │  └─ platform-user-create.ts  creates a team login (platform:create-user script and the Team screen)
│  │  │  │  ├─ billing/
│  │  │  │  │  ├─ company-subscription.ts  THE read seam of an organization's subscription (status via @erp/shared), trial row at sign-up
│  │  │  │  │  └─ seat-limit.ts            paid-seat check: 409 seat_limit_reached when every paid user seat is in use
│  │  │  │  │  ├─ invoice-parties.ts       seller and customer printed on a subscription GST invoice
│  │  │  │  │  ├─ billing-emails.ts        email outbox: queue (once), claim, retry
│  │  │  │  │  ├─ auto-renewal.ts          the live-renewal check and the one cancel path (customer, team, suspend)
│  │  │  │  │  ├─ online-period.ts         the period an online charge pays for (quote and posting share it)
│  │  │  │  │  └─ billing-email-templates.ts  words of the trial, invoice and failed-payment emails
│  │  │  │  ├─ razorpay/           Razorpay calls with plain fetch + signature checks (node:crypto)
│  │  │  │  ├─ stock/              THE stock ledger: stock.service.ts (movements in the caller's transaction, negative stock blocked), stock.repo.ts, quantity.ts, bin-rules.ts, posting-date.ts (no future date), stock-shortage.ts
│  │  │  │  ├─ dates/              india-date.ts: todayInIndia(), the one meaning of "today"
│  │  │  │  ├─ numbering/          document numbers PPP-MMYY-NNNN
│  │  │  │  │  ├─ document-number.ts            format / parse (pure)
│  │  │  │  │  ├─ numbering.service.ts          company series: next number inside the tenant transaction
│  │  │  │  │  └─ platform-numbering.service.ts platform series (SUB-MMYY-NNNN receipts; no company)
│  │  │  │  ├─ redis.ts            shared Redis connection
│  │  │  │  └─ testing.ts          buildTestApp() and other test helpers
│  │  │  ├─ db/
│  │  │  │  ├─ schema/<module>.ts    Drizzle tables for one module (masters.ts, sales.ts …)
│  │  │  │  ├─ schema/companies.ts   companies: the tenant root (no company_id)
│  │  │  │  ├─ schema/auth.ts        Better Auth user / session / account / verification (+ user.role_id)
│  │  │  │  ├─ schema/password-reset.ts password_reset_requests (no company_id; tenant role has no rights)
│  │  │  │  ├─ schema/invoice-emails.ts invoices + payment reminders to customers: outbox + log (company, RLS)
│  │  │  │  ├─ schema/low-stock-emails.ts low-stock alerts to Admins: outbox + items already alerted (company, RLS)
│  │  │  │  ├─ schema/email-usage.ts one row per email sent, per organization and user (insert only for a company)
│  │  │  │  ├─ schema/settings.ts    roles, role_permissions
│  │  │  │  ├─ schema/audit.ts       audit_log (write-only)
│  │  │  │  ├─ schema/masters.ts     uoms (and later the other masters)
│  │  │  │  ├─ schema/platform.ts    platform users, sessions, audit log, platform number series (no company_id; tenant role has no rights)
│  │  │  │  ├─ schema/billing.ts     company_subscriptions (one row per company), subscription_payments (SUB-MMYY-NNNN, cancel-only)
│  │  │  │  ├─ schema/platform-settings.ts platform_email_settings (one row, no company_id; tenant role has no rights)
│  │  │  │  ├─ schema/announcements.ts announcements + chosen organizations (platform), per-user dismissals (company, RLS)
│  │  │  │  ├─ schema/columns.ts     shared id + timestamp column helpers
│  │  │  │  ├─ schema/documents.ts   document header / line / tax-total / status-check column helpers
│  │  │  │  ├─ schema/dashboard.ts   user_dashboard_layouts (one layout per user, jsonb, RLS)
│  │  │  │  ├─ schema/index.ts      re-exports every module file
│  │  │  │  ├─ testing/test-database.ts  acquireTestDatabase(): the small_erp_test database
│  │  │  │  ├─ pg-errors.ts          PostgreSQL error inspection (unique violation → field error)
│  │  │  │  ├─ client.ts, plugin.ts, migrate.ts, migrations.test.ts
│  │  │  ├─ modules/routes.ts      registers every feature's routes (one line per feature)
│  │  │  ├─ modules/<module>/<feature>/
│  │  │  │  ├─ <feature>.routes.ts   Fastify routes: `config.access` + Zod + service call, nothing else
│  │  │  │  ├─ <feature>.service.ts  business rules, one `withTenant` transaction + its audit row
│  │  │  │  ├─ <feature>.repo.ts     Drizzle queries on a TenantTx (always also filtered by company_id)
│  │  │  │  └─ <feature>.test.ts     Vitest integration tests
│  │  │  ├─ modules/settings/users/test-support.ts  signUpAdmin(), signInWithRole() for every module test
│  │  │  ├─ modules/documents/     building blocks of purchase AND sales documents: document-lines (items,
│  │  │  │                         server GST pricing), line-units + line-units.repo (main or second unit
│  │  │  │                         of a line, factor snapshot, unit decimals), document-state (DRAFT/post/cancel
│  │  │  │                         guards), document-parties (supplier / customer billing state + company
│  │  │  │                         state), test-support (error readers)
│  │  │  ├─ modules/<module>/<module>-common/  what two features of ONE module share (purchase-common:
│  │  │  │                         GRN reference lock, test company; sales-common: SO delivery, challan
│  │  │  │                         reference lock, test company)
│  │  │  ├─ modules/<module>/<feature>/<feature>.import.ts  the feature's Excel importer (columns + rows → its own rules)
│  │  │  ├─ modules/imports/imports.routes.ts  lists every importer for the shared pipeline (one line per target)
│  │  │  ├─ modules/sales/invoice-email/  send a posted invoice or a payment reminder by email + the Sent emails log; the worker's side is invoice-email-outbox
│  │  │  ├─ modules/webhooks/      signed calls from outside services (Razorpay): public routes, signature checked
│  │  │  ├─ modules/settings/users/user-access.ts  switch a user off / on, temporary password, log out: one set of rules for the Users screen and the Cipherverse panel
│  │  │  ├─ modules/platform/billing-settings/  seller's GST details for subscription invoices (master admin)
│  │  │  ├─ modules/settings/setup-progress/  GET /api/settings/setup-progress: getting-started steps from real records
│  │  │  ├─ modules/me/profile/    GET /api/me/profile: the signed-in user's own details + current session (read-only)
│  │  │  ├─ modules/dashboard/layout/   GET / PUT /api/dashboard/layout + POST …/reset: the user's OWN layout (normalized, only permitted widgets)
│  │  │  ├─ modules/dashboard/widgets/  one loader per widget (`<id>.widget.ts`) + `widget-loaders.ts` (THE registry); routes
│  │  │  │                         `GET /api/dashboard/widgets/<id>` are generated from the shared catalogue (permission = `<screen>.view`);
│  │  │  │                         shared reads: dashboard-dates, sales-totals.repo, purchase-totals.repo, outstanding-totals.repo
│  │  │  ├─ modules/settings/company/  company details + prefixes, logo (company-logo.*), sales and purchase posting switches,
│  │  │  │                         email alert switches (email-alerts.*) (sales-posting.* / purchase-posting.* repo + service; the document services read them in their transaction)
│  │  │  ├─ modules/masters/item/  item CRUD, Excel import, photo (item-photo.*: PUT / DELETE / GET …/:id/photo)
│  │  │  ├─ modules/<module>/<feature>/<feature>-editable.ts  quotation, sales-order, purchase order: the one rule behind PATCH and `editable`
│  │  │  ├─ modules/settings/subscription/  GET /api/settings/subscription (summary + payments) and
│  │  │  │                         GET /api/settings/subscription/payments/:id/receipt.pdf (the platform
│  │  │  │                         receipt renderer, company from the session only; another company's → 404)
│  │  │  ├─ scripts/               server scripts run by hand (reset-password.ts → `admin:reset-password`,
│  │  │  │                         create-platform-user.ts → `platform:create-user`)
│  │  │  └─ jobs/                  background worker, its own process: worker.ts (entry), queue.ts (BullMQ
│  │  │                            schedules), one `<name>.job.ts` per job (billing, invoice + low-stock emails, low-stock check, trial reminders, clean-up)
│  │  └─ package.json
│  ├─ web/                         React + Vite app
│  │  ├─ src/
│  │  │  ├─ main.tsx
│  │  │  ├─ index.css              Tailwind + shadcn theme (generated by shadcn init)
│  │  │  ├─ core/
│  │  │  │  ├─ api/                api client (+ file download), ApiError, QueryClient, save-file, shared-query-keys (keys refreshed from many modules)
│  │  │  │  ├─ auth/               session hooks, route guards, login / sign-up (in steps: account, OTP, organization) / forgot password (email, OTP, new password) / forced change-password pages, ChangePasswordForm
│  │  │  │  ├─ account/            the user's own pages from the avatar menu: My profile (read-only), Security (password, last login, device)
│  │  │  │  │  ├─ session.api.ts        the session query (401 / organization_suspended = logged out) + why it ended
│  │  │  │  │  └─ session-sync.ts       app QueryClient: cache cleared on user/company change, global 401 / password_change_required / organization_suspended
│  │  │  │  ├─ theme/              Light / Dark / System: rules (theme.ts), ThemeProvider + useTheme; index.html applies it before first paint
│  │  │  │  ├─ forms/              useAppForm (TanStack Form), field components, server error → field mapping
│  │  │  │  │  ├─ FieldShell.tsx, use-field-props.ts   shared label / error / a11y frame of every field
│  │  │  │  │  ├─ TextField, PasswordField, TextareaField, NumberField, SelectField, ComboboxField, SwitchField
│  │  │  │  │  ├─ FormActions.tsx       Save + Cancel row
│  │  │  │  │  └─ select-options.ts     SelectField options from the shared backend constants
│  │  │  │  ├─ options/            server-searched dropdown: options.ts (pure, include / inactive rules), OptionsCombobox
│  │  │  │  ├─ active-status/      Active / Inactive: badge, filter options, deactivate / activate confirm button
│  │  │  │  ├─ permissions/        hasPermission, usePermission, <Can>, <RequirePermission> route guard (403)
│  │  │  │  ├─ excel-import/       "Import from Excel" button + dialog (template, preview errors in the DataTable, import), use-import-flow.ts, excel-import.api.ts
│  │  │  │  ├─ page/               PageHeader, PageQueryState (loading / not found / error), DetailList, record id, formats
│  │  │  │  ├─ hooks/              use-mobile (shadcn), use-debounced-value
│  │  │  │  ├─ layout/             app frame: shadcn sidebar, header, breadcrumbs, user menu
│  │  │  │  │  ├─ menu.ts               THE menu config (screen → path + icon + built) and the visibility filter
│  │  │  │  │  ├─ SubscriptionBanner.tsx  trial / grace / read-only notice above every page
│  │  │  │  │  ├─ user-menu.ts          avatar menu links (Profile, Security, Settings by permission)
│  │  │  │  │  └─ breadcrumbs.ts        crumbs from route `handle.breadcrumb`
│  │  │  │  ├─ pages/              home (welcome + lazy dashboard), not found, 403, route error
│  │  │  │  ├─ lib/cn.ts           the shadcn "utils" alias target
│  │  │  │  └─ router.tsx          route table (each feature's `<feature>.routes.tsx` is added here)
│  │  │  ├─ modules/dashboard/      the home page dashboard: DashboardBoard (lazy), dashboard.api.ts, dashboard-grid.ts (grid ⇄ layout),
│  │  │  │                         use-layout-saver.ts (debounced, ordered saves), widget-format.ts, components/ (frame, kind
│  │  │  │                         renderers Card / Chart / List, toolbar, AddWidgetPanel side panel, Reset to preset), widget-groups.ts (widgets by module),
│  │  │  │                         widgets/ (one view per widget + `widget-views.ts`, THE registry)
│  │  │  ├─ modules/<module>/
│  │  │  │  ├─ master-api.ts          (masters only) createMasterApi: list / record / create / update / (de)activate / export / options hooks
│  │  │  │  └─ <feature>/
│  │  │  │     ├─ <feature>.api.ts       API hooks (`createMasterApi(...)`), list config, page paths
│  │  │  │     ├─ <feature>.routes.tsx   routes: lazy pages + permission guards + breadcrumbs
│  │  │  │     ├─ <Feature>ListPage.tsx  columns + DataTable
│  │  │  │     ├─ <Feature>FormPage.tsx  create + edit pages (TanStack Form, backend-only validation)
│  │  │  │     ├─ <Feature>ViewPage.tsx
│  │  │  │     └─ components/            pieces only this feature uses
│  │  │  ├─ modules/settings/subscription/  Settings → Subscription: SubscriptionViewPage (plan, users, dates,
│  │  │  │                            payments), ReceiptDownloadButton (PDF receipt per payment), subscription.api.ts;
│  │  │  │                            the choose-plan page (/settings/subscription/choose-plan: plan, billing details, Razorpay)
│  │  │  ├─ platform/                 Cipherverse master admin, apart from the organization app (own login,
│  │  │  │  │                         layout, QueryClient; never imports the org session)
│  │  │  │  ├─ PlatformRoot.tsx, platform.routes.tsx, platform.api.ts, platform-query-client.ts, platform-paths.ts
│  │  │  │  ├─ auth/                  platform login / change-password pages, session guard
│  │  │  │  ├─ layout/                PlatformLayout, PlatformSidebar (platform-menu.ts), user menu
│  │  │  │  ├─ components/            status badges, ReasonDialog, ReceiptPdfButton, UserAccessMenu (login actions on a user), TemporaryPasswordField
│  │  │  │  └─ dashboard/, organizations/, payments/, due/, team/, billing-settings/   one folder per screen
│  │  │  ├─ components/ui/            shadcn/ui components (generated by `shadcn add`, never hand-edited)
│  │  │  ├─ core/navigation/          "return back": `?returnTo=` link builder, safe same-app path check
│  │  │  │                            (return-to.ts) and hooks (use-return-to.ts) for pages opened from another feature
│  │  │  ├─ components/contact-persons/  the "Contact persons" editor + view card shared by the customer,
│  │  │  │                            supplier, lead and lead-convert forms (a person is typed once, in its owner)
│  │  │  ├─ components/image-upload/  upload / change / remove one picture (company logo, item photo)
│  │  │  └─ components/data-table/    the one shared DataTable for all lists (TanStack Table v9, server paging/sort/search)
│  │  │     ├─ list-state.ts            list state ⇄ URL (pure, tested); use-list-state.ts (the hook)
│  │  │     ├─ columns.ts               table features + `dataTableColumnHelper<Row>()`
│  │  │     └─ DataTable.tsx + Toolbar, Search, ColumnsMenu, SortableHeader, Pagination, BodyState
│  │  ├─ e2e/<module>/<feature>.spec.ts  Playwright
│  │  └─ package.json
│  └─ site/                        public website (Astro, static): `/`, `/features`, `/pricing`, `/contact`,
│                                  `/privacy`, `/terms`, `/refunds` (`LegalLayout.astro`; date and email in `site.ts`)
│     └─ src/                      `pages/` (one file per address), `components/`, `layouts/`, `demo/` (the interactive account
│                                  book: pure rules + DOM), `pricing.ts` (prices from `@erp/shared`), `site.ts` (links, phones)
│                                  `components/previews/` + `previews.ts` (moving pictures of the feature blocks),
│                                  `assets/screens/` (real app screens of a made-up company; never a customer's data),
│                                  `assets/brand/` (tab icon, touch icon, link preview), `Logo.astro`, `BigSymbol.astro`
├─ packages/
│  └─ shared/src/                  Zod schemas + types used by api AND web
│     ├─ api/                      error codes, health
│     ├─ dashboard/                widget catalogue (`widget-catalogue.ts` = THE list + the add-a-widget recipe; one file per
│     │                            widget in `widgets/`), widget data shapes, presets, layout contract, pure layout geometry
│     ├─ billing/                  pure subscription rules: pricing (monthlyPrice), subscription-status (subscriptionStatus,
│     │                            SUBSCRIPTION_ACCESS), billing-period (nextPeriod, renewalPeriod, proRataExtraSeats),
│     │                            billing-dates (India date arithmetic), subscription (payment + summary schemas), subscription-gst, checkout
│     ├─ onboarding/               setup-progress (getting-started steps)
│     ├─ platform/                 platform-auth (login / session contract), organizations (master admin: counts only)
│     └─ <module>/<feature>.ts
├─ infra/docker-compose.dev.yml    local Postgres (5433) + Redis (6380)
├─ apps/api/Dockerfile             API image (Node 24 + Chromium headless shell), built from the repo root
├─ apps/web/Dockerfile             web image (Vite build on Nginx); apps/web/nginx/nginx.conf (SPA, gzip, /api proxy)
├─ docker-compose.prod.yml         VPS stack: web, api, worker, one-shot migrate, Postgres, Redis (GHCR images)
├─ .env.prod.example               production settings template (copied to .env.prod on the VPS)
├─ .dockerignore                   keeps node_modules, dist, .git and env files out of image builds
├─ .github/workflows/deploy-images.yml  push to main: `pnpm check`, then build + push images to GHCR
├─ scripts/dev.mjs                 `pnpm dev`: env file, Docker, API + web + worker together
├─ .githooks/pre-push              runs `pnpm check` before every push
├─ docs/                           TECH-STACK, FOLDER_STRUCTURE, DEVELOPMENT, DEPLOY
│  └─ brand/                       brand guidelines (`BRAND.md`, PDF and its HTML) and the logo files (`logo/`)
├─ .claude/                        project agents (erp-*) and skills
├─ CLAUDE.md
└─ README.md
```

## Module and feature names

Use kebab-case folder names. They match the README scope:

| Module folder | Feature folders                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `masters`     | `company`, `customer`, `supplier`, `item`, `uom`, `warehouse`, `payment-term`                                                                                                                                                                                                                                                                                              |
| `settings`    | `users`, `roles`, `subscription` (the organization's own plan, payment history and choose-plan), `setup-progress`                                                                                                                                                                                                                                                          |
| `crm`         | `lead`, `contact`, `follow-up`, `opportunity`                                                                                                                                                                                                                                                                                                                              |
| `sales`       | `quotation`, `sales-order`, `delivery-challan`, `sales-invoice`, `invoice-email`, `sales-return`                                                                                                                                                                                                                                                                                            |
| `purchase`    | `purchase-order`, `grn`, `purchase-bill`, `purchase-return`                                                                                                                                                                                                                                                                                                                |
| `inventory`   | `opening-stock`, `stock-ledger`, `stock-adjustment`, `reorder-alert`, `stock-transfer`, `bin`                                                                                                                                                                                                                                                                              |
| `accounts`    | `ledger`, `receipt`, `payment`, `outstanding`, `gst-tds` (shared by the reports: `party-sources.ts`, `accounts-dates.ts`; tests: `test-support.ts` payable, `receivables-test-support.ts` receivable; web: `party-sides.ts` supplier / customer side of the reports)                                                                                                       |
| `production`  | `daily-production`                                                                                                                                                                                                                                                                                                                                                         |
| `projects`    | `project`                                                                                                                                                                                                                                                                                                                                                                  |
| `dashboard`   | `layout`, `widgets` (one file per widget; recipe in `packages/shared/src/dashboard/widget-catalogue.ts`)                                                                                                                                                                                                                                                                   |
| `imports`     | none: `imports.routes.ts` lists the importers; each importer lives in its feature folder                                                                                                                                                                                                                                                                                   |
| `platform`    | `organizations`, `organization-users` (switch off / on, reset password, log out), `payments`, `due`, `dashboard`, `login-audit`, `announcements`, `email-settings`, `email-usage`, `billing-settings`, `team` (the Cipherverse team's own logins), `sessions` (who is logged in, users online now), `activity` (what the team did), `exports` (Excel of the lists), `platform-common` (Cipherverse master admin; routes under `/api/platform/`, `config.access: 'platform'`, never `withTenant` except read-only counts; `organization-users` changes a user as the tenant role). Web: `apps/web/src/platform/` (own login, layout, QueryClient; never imports the org session) |

A new module or feature needs a row here **in the same commit**.

## Building a master (API)

`apps/api/src/modules/masters/uom/` is the reference. For a new master, copy its four files:

1. **Schema** (`db/schema/masters.ts`): `company_id` + index, `lower(code)` unique index per company,
   a trigram GIN index on every searched column, `is_active`, timestamps, `created_by` /
   `updated_by`. `db:generate`, then a custom migration (`drizzle-kit generate --custom`) with
   `ENABLE` + `FORCE ROW LEVEL SECURITY` and the `<table>_tenant_isolation` policy (see
   `0003_tenant_security_and_role_backfill.sql`).
2. **`<feature>.repo.ts`**: functions take a `TenantTx`; one column map, one `listSpec`,
   list / all rows / options / find (`forUpdate`) / reference / insert / update; export the unique
   index name.
3. **`<feature>.service.ts`**: each call is ONE `withTenant(...)` with its `writeAudit(...)`; unique
   violation → `fieldErrors([{ path: 'code', … }])`; newly selected references through
   `assertActiveReferences`; auto codes through `nextCode(t, …, CODE_PREFIXES.customer)`.
4. **`<feature>.routes.ts`**: every route has `config.access: { permission: 'masters.<x>.<action>' }`
   and the shared schemas; add one line to `modules/routes.ts`.
5. **`<feature>.test.ts`**: copy `uom.test.ts` (CRUD, duplicate code, inactive, list, options,
   export, isolation, permissions).

## Building a master screen (web)

`modules/masters/uom/` is the reference. For a new master (customer, supplier, item, warehouse,
payment term), copy its four files and change only what differs:

1. **`<feature>.api.ts`**: `createMasterApi<Record, Input>({ path, key, recordSchema, listSchema, exportFileName })`
   with the shared schemas; the list config's `sortable` from the shared `<feature>ListQuerySchema`
   (plus `filters: { itemType: [...] }` for extra filters); the page paths.
2. **`<Feature>ListPage.tsx`**: module-level columns (`dataTableColumnHelper<Row>()`, the column id is
   the server's sort name), `useListState(CONFIG)`, `api.useList(toListQuery(list.state))`,
   `<DataTable columns list query rowHref … />`. Extra filters go in the `filters` prop. New and
   Export buttons in `<Can>`.
3. **`<Feature>FormPage.tsx`**: `<Feature>CreatePage` + `<Feature>EditPage` around one form. Form values
   are what the user types (strings); no client validation; `serverFormErrors` + `applyServerFieldErrors`
   on failure; fields `field.TextField / NumberField / TextareaField / SelectField (options from
select-options.ts) / ComboboxField (source = <other>Api.options) / SwitchField`; `form.FormActions`.
   Auto-code masters: prefill `code` from `GET …/next-code`.
4. **`<Feature>ViewPage.tsx`**: `PageQueryState` until loaded, `PageHeader` with `ActiveBadge`,
   `ActiveToggleButton` (in `<Can permission="…deactivate">`) and Edit (in `<Can permission="…edit">`),
   `DetailList` of the fields.
5. **`<feature>.routes.tsx`** + one line in `core/router.tsx` (under its module) + set `built: true` in
   `core/layout/menu.ts`.

## Printing a document (PDF)

`modules/purchase/order/order-print.ts` is the reference. The layout, escaping, formats, amount in
words and the Chromium engine are shared (`core/pdf/`); a document adds only:

1. **Permission:** add `'print'` to the screen's actions in `packages/shared/src/core/permissions.ts`
   (`actions: [...DOCUMENT_ACTIONS, 'print']`) and a custom migration that grants
   `<screen>.print` to every default Manager role (see `0026_purchase_order_print_permission.sql`).
2. **`<feature>-print.ts`** (the "template file"): `load<Doc>Print(ctx, files, id)` reads the
   document, its lines, the party block, the HSN codes and `findPrintCompanyRow(t)` in ONE
   `withTenant`, then `toPrintCompany(row, files)`; a pure `toPrintable<Doc>(data)` maps it to a
   `PrintableDocument` (title, number, watermark for DRAFT / CANCELLED, parties, details, body
   `priced` with GST totals or `quantity` for a challan); `print<Doc>()` renders it with
   `renderDocumentHtml` + `renderer.render(…, { footerText })`. Extra reads go in
   `<feature>-print.repo.ts` (every query filtered by `t.companyId`). Shared reads: item HSN codes
   in `modules/documents/document-print.repo.ts`, customer Bill to / Ship to blocks in
   `modules/sales/sales-common/customer-print.repo.ts`. Also built: sales invoice
   (`sales-invoice-print.ts`) and delivery challan (`delivery-challan-print.ts`).
3. **Route** in `<feature>.routes.ts`: `GET …/:id/pdf`, `config.access: { permission: '<screen>.print' }`,
   `sendPdf(reply, pdf.fileName, pdf.bytes)` with `printFilesOf(request)` and `app.pdf`.
4. **Web:** `<DocumentPdfButton path=… fileName=… permission="<screen>.print" />` in the View
   page's header actions (`components/document/DocumentPdfButton.tsx`).
5. **Tests:** `<feature>-print.test.ts` with the recording renderer (`deps: { pdf }`): content,
   permission (Staff 403), another company's document 404 and never rendered.

## Where things never go

- Working notes, plans or handoffs stay out of `.claude/` and the source tree. Durable knowledge goes to SecondBrain (`projects/SmallERP/`).
- No `utils/`, `helpers/` or `common/` junk drawers. Code used by every module goes in `core/`, with one clear file per purpose.
- The marketing site (`apps/site`) never imports from `apps/api` or `apps/web`, and holds no business logic or secrets.
- Env files: `apps/api/.env` (dev, from `apps/api/.env.example`) and, at deploy time, `.env.prod` at the root with its `.env.prod.example`. The web app has no env variables yet; `apps/web/.env` is added only when it first needs one.

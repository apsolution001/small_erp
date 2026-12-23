# Tech Stack — Small ERP

| Field | Value |
|---|---|
| **Status** | **Approved — fixed** (2026-12-09) |
| **Date** | 2026-12-09 |
| **Product** | Small ERP, sold as a web app. One shared app used by **many organizations** |
| **Scope** | 37 Basic ERP features. Source: `ERP how much cover.xlsx` (sheet **Small ERP**). Big / Custom ERP parts are a separate project |
| **Built in by default** | Users, roles and permissions, reports and dashboard |
| **UI** | Basic and easy. English only |

## The rule: nothing outside this list

- Use **only** the tools in this file. No other framework, library, service or cloud.
- Need something new? Ask the owner first. After approval, add it here with the reason and a change log line, **in the same commit** as the code that uses it.
- Data stays on **our own VPS**. No outside login, database, file storage or hosting service.

## Main idea

- **TypeScript everywhere**: frontend, API and shared types. One language for a small team.
- **The frontend and API are separate apps.** The API can later serve a mobile app (planned for after market fit) without a rewrite.
- **Multi-organization (multi-tenant):** one database. Every business table has a `company_id`, and the API adds it to every query from the logged-in user. PostgreSQL Row-Level Security is a second safety net. One organization never sees another's data.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend app | React + TypeScript + Vite | Big ecosystem, easy to hire for |
| UI kit | Tailwind CSS + **shadcn/ui** | Use shadcn components first; build custom only when shadcn has none. Keep **shadcn default spacing** (sizes, padding, gaps). Don't restyle it per screen |
| Tables / lists | **TanStack Table** (shadcn Data Table pattern) | Sorting, filters, server-side paging, column show/hide, row selection. One shared `DataTable` component for every list |
| Dashboard layout | **react-grid-layout** (v2) | Drag, drop, resize and auto-pack (vertical compaction) of the dashboard widgets. Only on the dashboard, lazy-loaded |
| Charts | **Recharts** through shadcn's **Chart** component (`components/ui/chart.tsx`, `ChartContainer`) | The shadcn standard for charts; colours from the theme (`--chart-1…5`), so dark mode works. Lazy-loaded with the dashboard |
| Server data in the browser | TanStack Query | Caching, loading states and refetching for lists and forms |
| UI state | React state + Context | Small screen state and the logged-in user. **No Redux, no Zustand, no global store library** |
| Forms and validation | **TanStack Form** + Zod | ERP is form-heavy. Same TanStack family as TanStack Query. Zod schemas are **shared** between frontend and API |
| API server | Node.js + TypeScript (**Fastify**) | Same language as the frontend, shared types, fast |
| Database | PostgreSQL | Strong for money, stock and accounting data (transactions, constraints) |
| Database tool (ORM) | **Drizzle ORM** + drizzle-kit (migrations) | Same as our other apps. Close to SQL. Works with Better Auth |
| Cache and background jobs | Redis + BullMQ | PDF generation, notifications, Excel import run as jobs |
| Login | **Our own auth** in our API (Better Auth) | Users stay in our PostgreSQL. No outside login service |
| Roles and permissions | Built in, stored in PostgreSQL, checked in the API on every request | Default part of the product |
| PDF (invoice, PO, challan) | Headless Chromium (Playwright) with HTML/CSS templates | Templates with the organization's logo |
| Excel import / export | exceljs | Upload masters and opening stock (Basic ERP feature). **Every export is Excel (.xlsx), never CSV** (owner, 2026-12-23) |
| File storage (logos, PDFs, uploads) | **Our own server disk** | No Cloudflare R2, no AWS S3 |
| File upload | **@fastify/multipart** (official Fastify plugin, exact version) | Company logo, item photo and Excel import now; attachments later. Size and type limits set per route |
| Tests | Vitest (unit + integration) + Playwright (e2e) | Same tools for frontend and API |
| Marketing website | **Astro** + Tailwind CSS, static output, in `apps/site` | **Display only** (product, features, pricing, contact). Fast and good for Google search. No login, data or business logic: sign-up and login buttons link to the React app, and any form posts to the Fastify API |
| Hosting | Own VPS, Docker Compose, Nginx + Let's Encrypt | Same as our other apps |

### Tooling (same as NestingWebApp)

| Area | Choice |
|---|---|
| Node | 24 (`.nvmrc`) |
| Package manager | **pnpm** through corepack, workspaces (`apps/*`, `packages/*`) |
| Lint and format | ESLint (typescript-eslint strict, react-hooks) + Prettier (+ Tailwind plugin) |
| Page routing | **React Router** |
| API dev runner | tsx watch |
| Postgres driver | postgres (postgres.js), used by Drizzle |
| Redis client | ioredis (rate limits, BullMQ) |
| API security | @fastify/helmet, @fastify/cors, @fastify/rate-limit |
| Icons, dates | lucide-react (shadcn default), date-fns |
| shadcn base | Radix (`radix-ui`), style `radix-nova`, base colour neutral, Geist font |
| Pre-push gate | `.githooks/pre-push` runs `pnpm check` (lint, format, typecheck, tests, build) |
| CI and images | **GitHub Actions** runs `pnpm check` on push to `main`, then builds the API and web Docker images and pushes them to **GHCR** (GitHub Container Registry). The owner pulls them on the VPS (`docs/DEPLOY.md`) |

TanStack Form (1.x, reads the shared Zod schemas directly) was added with the login pages. TanStack Table is added with the first list screen (it is now v9; check the shadcn Data Table pattern against it then).

Versions: the latest stable version at build time, pinned in `package.json`.

## Which part of the stack builds each module

| Module | Features | Built with |
|---|---|---|
| Masters | Company, Customer, Supplier, Item, UOM, Warehouse, Payment Terms | React forms, Fastify API, PostgreSQL |
| CRM | Leads, Contacts, Follow-ups, Pipeline | React, Fastify API, PostgreSQL |
| Sales | Quotation, Sales Order, Delivery Challan, Invoice, Return | React, Fastify API, PostgreSQL, PDF via Playwright |
| Purchase | PO, GRN, Purchase Bill, Return | React, Fastify API, PostgreSQL, PDF via Playwright |
| Inventory | Opening Stock, Stock Ledger, Adjustment, Low-stock Alert | Fastify API, PostgreSQL transactions, BullMQ for alerts |
| Accounts | Ledgers, Receipts, Payments, Outstanding, GST/TDS calculation | Fastify API, PostgreSQL transactions |
| Production | Daily Production Entry (FG + RM + Scrap, Copy to New) | React, Fastify API, PostgreSQL transactions |
| Warehouse | Multiple Locations, Bins, Stock Transfer (stock only) | React, Fastify API, PostgreSQL |
| Projects | Projects (basic) | React, Fastify API, PostgreSQL |
| Notifications | Email only | BullMQ jobs. **SMTP through nodemailer**, one platform-level SMTP account set in the Cipherverse panel (Google, ZeptoMail or any provider). No WhatsApp / SMS (owner, 2026-12-14) |
| Document printing | PDF templates with logo | Playwright, server disk |
| Import / Export | Excel upload and Excel (.xlsx) download, no CSV | exceljs, BullMQ |

## Fixed product rules that shape the code

- **Item type** is a fixed backend list: **RM / FG / Scrap**. The user picks from a dropdown and cannot add types.
- **The Item master** holds HSN code, tax rate, UOM, price and item type. There is no separate Tax/HSN or Price List master.
- **Company = organization.** No branches. Users are that organization's employees (no separate Employee master).
- **Every stock change** (GRN, invoice, production, transfer, adjustment) writes to the stock ledger inside **one database transaction**.

## Hosting — our own VPS

| Part | Where on the VPS |
|---|---|
| Frontend app | Static files served by Nginx |
| Marketing website | Static files (Astro build) served by Nginx |
| API server | Node.js app in Docker |
| Background workers (PDF, Excel, notifications) | Node.js workers in Docker |
| Database | PostgreSQL in Docker |
| Redis | Redis in Docker |
| Files | A folder on the VPS disk, for example `/data/files/<companyId>/` |
| HTTPS | Nginx + Let's Encrypt certificate |

- Users never get a direct link to the files folder. The API checks login and `company_id` first, then sends the file.
- A daily backup of the database and the files folder to another machine is a must.

## Not used (do not add)

| Not used | Use instead |
|---|---|
| Next.js, Remix, Angular, Vue | React + Vite (app), Astro (marketing site) |
| WordPress, Webflow, Wix for the marketing site | Astro |
| Express, NestJS | Fastify |
| Prisma, Sequelize, TypeORM | Drizzle ORM |
| MySQL, MongoDB | PostgreSQL |
| Clerk, Supabase, Firebase, Auth0 | Better Auth on our API |
| Vercel, Railway, AWS, Cloudflare, managed databases | Own VPS |
| AWS S3, Cloudflare R2 | Own server disk |
| AG Grid, MUI DataGrid, other table libraries | TanStack Table + shadcn Data Table |
| MUI, Ant Design, Chakra, Mantine, other component kits | shadcn/ui |
| TanStack Router, Wouter | React Router |
| npm, yarn, bun workspaces | pnpm |
| Biome, Rome | ESLint + Prettier |
| pg (node-postgres), node-redis | postgres.js, ioredis |
| Redux, Zustand, MobX (any global store) | TanStack Query (server data) + React state / Context (UI) |
| React Hook Form, Formik | TanStack Form |
| pdfmake, jsPDF, Puppeteer | Playwright (PDF) |
| Schema-per-company or database-per-company | One database, `company_id` + Row-Level Security |
| Jest | Vitest |
| Big / Custom ERP features (BOM, Work Order, QC, Batch/Serial, Service/AMC, Tally, Payment Gateway, SSO, …) | Separate project |

## Open questions

1. ~~Email provider~~ Decided 2026-12-14: ZeptoMail; changed 2026-12-16 to SMTP (nodemailer) with the provider chosen in the Cipherverse panel (see change log).
2. ~~WhatsApp and SMS providers~~ Decided 2026-12-14: notifications are email only.
3. How organizations pay for the app (subscription and per-user cost): decide later.

## Change log

| Date | Change |
|---|---|
| 2026-12-09 | First version. **Stack approved and fixed** by the owner: React + Fastify + PostgreSQL + Drizzle, own auth, own VPS. |
| 2026-12-09 | Locked the rest: **TanStack Form** + Zod for forms, Vitest + Playwright for tests, Playwright PDF + exceljs, one database with `company_id` + Row-Level Security. |
| 2026-12-09 | Added the **Astro** marketing website (`apps/site`, display only). Made "no Redux / no global store" explicit. |
| 2026-12-09 | Added **TanStack Table** for list screens (shadcn Data Table). UI rule: shadcn first, shadcn default spacing. |
| 2026-12-09 | Tooling fixed (same as NestingWebApp): pnpm, ESLint + Prettier, React Router, tsx, postgres.js, ioredis, Fastify helmet/cors/rate-limit, lucide-react, date-fns. |
| 2026-12-09 | Added **@fastify/multipart** for file uploads (owner approved; company logo first). |
| 2026-12-11 | **Playwright** (exact version) added to the API for document PDFs. Interactive prints (one document, user waiting) render **inline** in the API with a concurrency cap and timeout, not as a BullMQ job; bulk / emailed PDFs will be BullMQ jobs calling the same renderer. |
| 2026-12-11 | **exceljs** (4.4.0, already approved) added with the Excel import of masters and opening stock. Imports run **inline** in the API request, capped at 5 MB and 5,000 rows per file (validated and written in seconds in one transaction); BullMQ stays the plan for larger imports once a worker process exists. |
| 2026-12-14 | **Email provider: ZeptoMail (Zoho)**, approved by the owner. Sent through its REST API with plain `fetch` (no SDK, no SMTP library such as nodemailer). Code: `apps/api/src/core/email/` (`app.email`). Settings: `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_API_URL` (India endpoint by default), `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`; without a token nothing is sent (logged as skipped). Needs a sender domain verified in ZeptoMail (SPF + DKIM). |
| 2026-12-14 | **Notifications are email only** (owner: no WhatsApp / SMS). Email now goes through ZeptoMail's **official SDK `zeptomail` (8.1.0, exact)**, as the owner asked, replacing the plain-`fetch` client. It brings `axios` as its only dependency; its postinstall (an advert) is denied in `pnpm-workspace.yaml`. Its .d.ts files don't resolve under `NodeNext`, so `core/email/zeptomail-sdk.ts` types the parts we use. `ZEPTOMAIL_API_URL` is replaced by `ZEPTOMAIL_URL` (a host such as `cpaas.zoho.com/`; required with a token). |
| 2026-12-14 | **Deploy files** (owner: "only make the Docker files"; images on GHCR, owner deploys on own VPS). **GitHub Actions** (gate + image build) and **GHCR** (image registry, images only: no data leaves the VPS) added. Images: API on `node:24-bookworm-slim` + Playwright's Chromium headless shell + Noto fonts; web on `nginx:alpine` (SPA, gzip, proxies `/api`). Both non-root. `docker-compose.prod.yml` runs web, api, a one-shot `migrate`, PostgreSQL 17 and Redis 7. |
| 2026-12-15 | **react-grid-layout** (^2.4.0) and **Recharts** (3.8.0, the version shadcn's Chart component installs, via `shadcn add chart`) added for the dashboard (REMAINING-WORK item 7), **approved by the owner 2026-12-15**. Predefined widgets (cards, charts, lists) that each user arranges by drag and drop and resize; layout saved per user on the server. Both load only with the dashboard (lazy chunk). |
| 2026-12-16 | **nodemailer** (10.6.7, exact; ships its own types, so no `@types/nodemailer`), **owner approved, replaces the zeptomail SDK, one SMTP path for Google / ZeptoMail / any provider**. The SMTP settings (host, port, STARTTLS / SSL / none, username, password, from address and name) are ONE platform row (`platform_email_settings`) saved in the Cipherverse panel, not env vars; the password is encrypted with AES-256-GCM (`node:crypto`, key `SETTINGS_ENCRYPTION_KEY`, required at boot) and never returned by the API. The transporter is rebuilt when the settings change (no restart). Removed: the `zeptomail` package (and its `axios`), `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_URL`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`. Code: `apps/api/src/core/email/`, `apps/api/src/core/crypto/`, `apps/api/src/modules/platform/email-settings/`. |
| 2026-12-23 | **Exports are Excel only** (owner: "export as Excel, not CSV"). Every list and report export sends a real `.xlsx` built with **exceljs** (already approved, no new library) through `apps/api/src/core/export/xlsx.ts`: bold frozen header, amount / quantity columns as real numbers, codes and phone numbers kept as text, values never written as formulas. GST & TDS is one file with one sheet per section. `core/export/csv.ts` is removed; do not add CSV exports. |

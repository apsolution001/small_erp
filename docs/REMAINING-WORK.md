# SmallERP — Remaining work to complete the project

> Copy of the SecondBrain note `projects/SmallERP/Remaining.md` as of 2026-12-14, with the owner's notes on items 7–11 worked in. The SecondBrain note is the one kept up to date; refresh this copy when a phase finishes.

Current state: Status (SecondBrain `projects/SmallERP/Status.md`) · Ideas for later: Improvements (SecondBrain `projects/SmallERP/Improvements.md`) · Decisions: Sales (SecondBrain `projects/SmallERP/decisions/2026-12-11-sales-fields.md`), Accounts + Projects (SecondBrain `projects/SmallERP/decisions/2026-12-11-accounts-projects.md`), Pricing (SecondBrain `projects/SmallERP/decisions/2026-12-09-pricing.md`).

**Built: about 74%. Remaining: about 26%** (2026-12-14). Everything built is in `main` on GitHub (last merge 1178426), and the full gate is green (shared 36, web 639, API 857 tests). The owner's rule: build every README feature fast first, then improve.

## Summary

| # | Work | Share | Can start now? | Waiting on |
|---|---|---|---|---|
| 1 | Sales glue: menu entries, "Create sales order" button, shared schemas | <1% | ✅ yes | nothing |
| 2 | Code review of the merged code (ERP rules + security) | — | ✅ yes | nothing |
| 3 | Accounts part 2: customer receipts, receivables ledger + outstanding | ~6% | ✅ yes | nothing (defaults approved) |
| 4 | Sales Invoice + Delivery Challan PDFs | ~1% | ✅ yes | nothing |
| 5 | Profile menu (Profile, Security, Theme Light / Dark / System, Log out) + dark mode | ~2% | ✅ built on `feat/profile-menu-dark-mode` (not merged) | owner: visual check in dark |
| 6 | Notifications (**email only**, SMTP): which emails, templates, background job | ~2% | ✅ yes | owner saves the SMTP settings in the Cipherverse panel |
| 7 | Dashboards: widgets shown by permission, each user arranges their own (drag & drop, auto layout, presets) | ~4% | ⚠️ after library approval | **owner:** approve the layout library (react-grid-layout) |
| 8 | Cipherverse master admin (whole app: organizations, users, admin tasks) + user-wise subscription payments | ~4% | ❌ | **owner:** answer the billing questions |
| 9 | Bins (rack / shelf inside a warehouse), industry standard | ~1% | ✅ yes | nothing (decided by the standard) |
| 10 | Deploy files: Dockerfiles, GitHub Actions → GHCR images, compose + env example (owner deploys on own VPS) | ~3% | ✅ yes | nothing |
| 11 | Marketing website (Astro) | ~3% | ❌ | **ask the owner last**, after everything else |
| — | **Total remaining** | **~26%** | | |
| Later | Mobile app | — | — | after launch |

Shares are rough estimates of the whole project, and the total is their sum. (Earlier totals of 15–19% were a summing mistake; the items always added up to more. Corrected 2026-12-14.)

**Suggested order:** 1 → 2 → 3 → 4 → 5 → 9 → 10 → 6 (email) → 7 (after library approval) → 8 (after the billing answers) → 11 (ask the owner last).

---

## Details

### 1. Sales glue (<1%) — can start now
The Sales screens (Sales Order, Delivery Challan, Sales Invoice, Sales Return) are built and merged, but users can't reach them yet.
- **Menu:** `apps/web/src/core/layout/menu.ts` lines 109–117 still have `built: false` for `sales.order`, `sales.challan`, `sales.invoice` and `sales.return`. Set them to `built: true`, so they show in the sidebar (still filtered by permission).
- **Quotation → Sales Order:** add a "Create sales order" button on the Quotation view that opens a new Sales Order with the quotation's lines (the API already supports the quotation link).
- **One contract, not two:** `salesInvoiceBillableSchema` is defined twice, in `apps/api/.../sales-invoice-billable.contract.ts` and `apps/web/.../sales-invoice-billable.ts`. The same goes for the challan-options query schema. Move both into `packages/shared` (layer rule: shared Zod first).
- **Done when:** a user with the Sales permissions can do Quotation → Order → Challan → Invoice → Return from the menu, and the gate is green.

### 2. Code review (—) — can start now
- Run `erp-reviewer` (tenant isolation, stock ledger + transactions, permissions, stack lock, folder rules, scope) and `security-scanner` on everything merged on 2026-12-14 (Sales, Accounts payable, Production, Stock Transfer, Projects, PDF, Excel, email).
- Fix the real findings one by one, each on its own branch.
- **Done when:** there are no open high or medium findings.

### 3. Accounts part 2 — receivables (~6%) — can start now
**Built on branch `feat/accounts-receivables` (2026-12-15), tests written but not yet run (to run after merge).** The supplier side (payments, TDS, ledger, outstanding, GST/TDS report) is done. The customer side mirrors it. Defaults are approved in Accounts + Projects (SecondBrain `projects/SmallERP/decisions/2026-12-11-accounts-projects.md`).
- **Receipt (RCP):** money received from a customer against one or many sales invoices, with part payments, advances kept on account and over-allocation blocked. A posted receipt is never edited (cancel and re-enter). Number `RCP-MMYY-NNNN`.
- **Customer TDS** deducted by the customer on a receipt.
- **Receivables ledger + outstanding** with ageing, the same as the payables screens.
- **Invoice paid amount / balance** shown on the invoice. An invoice can't be cancelled while a receipt is allocated to it.
- Layers: db schema + migration → shared Zod → API → web → tests (tenant leaks, allocation rules, cancel rules).

### 4. Sales Invoice + Delivery Challan PDFs (~1%) — can start now
- The print engine from the Purchase Order PDF is reused (`apps/api/src/core/pdf/`): one template plus one route each, with the company logo, watermarks for draft and cancelled, and amount in words on the invoice.
- New permissions `sales.invoice.print` and `sales.challan.print`, and a print button on both view screens.
- Later, the invoice PDF becomes the email attachment (item 6).

### 5. Profile menu + dark mode (~2%) — built, branch `feat/profile-menu-dark-mode` (2026-12-14, not merged)
Owner decision 2026-12-14: the profile is **display only** (no self-editing; an admin changes users in Settings → Users).

Built (avatar menu `apps/web/src/core/layout/UserMenu.tsx`, top to bottom):
1. **Header:** name, email, role.
2. **Profile** → `/account/profile`: name, email, mobile, role, company, last login (read-only).
3. **Security** → `/account/security`: change password (moved here; `/change-password` now only serves the forced change after an admin reset and otherwise redirects here), last login, the signed-in device, and the one-device-per-user note.
4. **Theme:** Light / Dark / System with a check on the current one. Saved per browser, System by default, follows the OS, applied by an inline script in `index.html` before the first paint. Own small provider (`core/theme/`), no library.
5. **Notifications:** disabled, "Soon" (email notifications are item 6).
6. **Settings** → company settings, only with `masters.company.view`.
7. **Log out.**

API: `GET /api/me/profile` (any signed-in user, own data from the session; last login = the current session's start, since one device at a time). No PATCH.

Dark mode: no hard-coded light colours were found in screens (DataTable, forms, pipeline board, stock badge use theme tokens). **Still to do: a visual check of every screen in dark in a browser**, especially the sidebar company logo (a dark logo on the dark background may be hard to see).

### 6. Notifications — email only (~2%) — can start now
- **Owner (2026-12-14): notifications are email only** (no WhatsApp, no SMS). Since 2026-12-16 they go through **SMTP (nodemailer)**, so Google, ZeptoMail or any provider works.
- **Email sending is done:** `app.email` in `apps/api/src/core/email/` sends over SMTP with the settings saved in the Cipherverse panel (Email settings, F1, 2026-12-16; replaced the ZeptoMail SDK). Nothing sends email yet.
- **To build:** a BullMQ worker process, the list of emails with their templates (for example invoice sent with the PDF attached, payment reminder, password reset, trial ending), a send log, and retry for "try later" failures.
- **Owner:** pick the SMTP provider, verify the sending domain (SPF + DKIM, needs the domain from item 10), and save host / port / user / password / sender in the Cipherverse panel → Email settings, then "Send test email".

### 7. Dashboards: permission-based widgets + your own layout (~4%) — direction decided
**Owner's direction (2026-12-14):** the dashboard isn't fixed per role. It's a set of **widgets** (cards, charts, lists), and each one shows only when the user has permission for its module (for example, the Accounts widgets only for someone with an Accounts permission). Each user **arranges their own dashboard**: drag and drop, resize, auto layout. There are also a few **presets** to start from.
- **Widget catalogue** (each tied to a module permission), for example: sales and purchase this month, receivables and payables outstanding, low stock, pending sales and purchase orders, today's GRNs and challans, transfers, my quotations, follow-ups due, pipeline, today's production.
- **Presets** (a starting layout the user can change): Owner / Admin, Sales, Store / Inventory, Accounts, Production. A preset only places the widgets the user may see.
- **Layout per user:** saved on the server (the user's own row, scoped by company), with "Reset to preset". A widget for a permission the user later loses is hidden automatically.
- **Auto layout:** packs the widgets with no gaps. The user can also move and resize freely.
- Every widget's numbers come from an API that checks permission and company. Built with shadcn cards + the shared chart rules.
- **Owner (stack lock):** drag, drop and resize need a layout library. My proposal is **react-grid-layout** (drag + resize + auto-pack, widely used); **dnd-kit** is the alternative if resize isn't needed. Needs your approval before it goes into TECH-STACK.

### 8. Cipherverse master admin + user-wise payments (~4%) — waiting on the owner
**Owner's direction (2026-12-14):** it manages the whole app's users and every necessary admin task, for all organizations.
- A platform panel for the Cipherverse team only. It manages every organization using the app (sign-up date, trial / active / grace / expired / suspended, users and seats, last logins, audit) and the subscription payments they make.
- Payments are **per user seat**: the price comes from the active-user count (pricing (SecondBrain `projects/SmallERP/decisions/2026-12-09-pricing.md`)). Payments are received outside the app (UPI / bank) and entered by hand by the team, because a payment gateway is out of scope.
- Full design: subscription billing proposal (SecondBrain `projects/SmallERP/active/subscription-billing.md`).
- **Owner questions:** grace days, expired = read-only or blocked, when the setup fee is charged, mid-month seat price rule, billing date, receipt PDF + number series, payment modes, whether the admin sees business data or only counts, separate login or a platform role, refund rule.

### 9. Bins (~1%) — can start now (owner: "decide by the industry standard")
Decided to the common ERP standard (as in Odoo / ERPNext / SAP storage bins):
- **Warehouse setting "Uses bins"** (off by default). Warehouses without bins work exactly as today.
- **Bin master:** code (unique within its warehouse), name, warehouse, active / inactive. One level only: the code carries the location, for example `A-01-03` (aisle A, rack 01, shelf 03). No separate zone / rack / shelf tables in Basic ERP.
- **On stock lines** (opening stock, GRN, purchase return, delivery challan, sales return, adjustment, transfer, production entry): a bin is **required when the warehouse uses bins**, and hidden otherwise.
- **Stock:** the stock ledger and stock on hand are kept per item + warehouse + bin. Negative stock stays blocked, now checked per bin. A **bin-to-bin move** inside one warehouse is a stock transfer.
- A bin with stock can't be deactivated or deleted. "Uses bins" is fixed once the warehouse has stock history (2026-12-28).

### 10. Deploy files (~3%) — can start now (owner: "only make the Docker files")
**Owner's direction (2026-12-14):** we only make the files for deploying. The image is built by GitHub Actions and pushed to **GHCR** (GitHub Container Registry), and the owner deploys it on their own VPS.
- **Dockerfiles:** API (Node + Playwright Chromium for PDFs) and web (static build served by Nginx), multi-stage, non-root.
- **GitHub Actions workflow:** on push to `main`, run the gate (`corepack pnpm check`), then build and push the images to `ghcr.io/apsolution001/small_erp-*` tagged `latest` + commit SHA.
- **`docker-compose.prod.yml`:** API, web, worker, Postgres, Redis, using the GHCR images. The DB migrate step runs on start.
- **`.env.prod.example`** at the repo root (client + server variables in one file, per the env rule), and a short **deploy README**: first run, update (`docker compose pull && up -d`), backup of the database + files folder, `TRUST_PROXY=1`, `client_max_body_size` ≥ 5 MB.
- The owner's VPS, domain and SSL are the owner's side. The domain is also needed to verify the email sending domain.

### 11. Marketing website (~3%) — ask the owner last
- Astro site in `apps/site`: product, features, pricing (from the pricing decision), contact. It uses real screenshots.
- **Owner's direction (2026-12-14):** don't start it. Ask the owner once everything else is done.

---

## Waiting on the owner (all questions in one place)
1. SMTP provider, verified sender domain, and the SMTP settings saved in the Cipherverse panel (owner does it later; notifications are email only).
2. Dashboard layout library: approve **react-grid-layout** (or dnd-kit) — item 7.
3. Master admin + billing questions (item 8).
4. ~~Profile page: which fields a user may edit~~ Decided 2026-12-14: none, the profile is display only — item 5.
5. Move the Projects files from `modules/masters/project` to `modules/projects/project` (folder rule)? yes / no
6. Small confirmations under "Owner" in Improvements (SecondBrain `projects/SmallERP/Improvements.md`) (all built with a default, so nothing is blocked).

## Known follow-ups (small, from the 2026-12-12 merge)
- The Excel customer / supplier import doesn't include the new opening balance and TDS % fields (they get defaults) — owner decision.
- A dev database that ran a feature branch's own migration numbers must be reset before `db:migrate`.
- PDF tests need `corepack pnpm --filter @erp/api exec playwright install chromium --only-shell` on a new machine.

## How to run it on this PC
- Start Docker Desktop, then `corepack pnpm dev` in `D:\cipherverse\small_erp` (API on port **3002**, because 3001 is the FreeLLMAPI container; set in `apps/api/.env`).
- After every pull: `corepack pnpm --filter @erp/api db:migrate`.
- Open http://localhost:5174. A forgotten password: `corepack pnpm --filter @erp/api admin:reset-password <email>`.

# SmallERP — Remaining work to complete the project

> Copy of the SecondBrain note `projects/SmallERP/Remaining.md` as of 2026-12-14. The SecondBrain note is the one kept up to date; refresh this copy when a phase finishes.

Current state: Status (SecondBrain `projects/SmallERP/Status.md`) · Ideas for later: Improvements (SecondBrain `projects/SmallERP/Improvements.md`) · Decisions: Sales (SecondBrain `projects/SmallERP/decisions/2026-12-11-sales-fields.md`), Accounts + Projects (SecondBrain `projects/SmallERP/decisions/2026-12-11-accounts-projects.md`), Pricing (SecondBrain `projects/SmallERP/decisions/2026-12-09-pricing.md`).

**Built: about 82%. Remaining: about 18%** (2026-12-14). Everything built is in `main` on GitHub (last merge 1178426), and the full gate is green (shared 36, web 639, API 857 tests). The owner's rule: build every README feature fast first, then improve.

## Summary

| # | Work | Share | Can start now? | Waiting on |
|---|---|---|---|---|
| 1 | Sales glue: menu entries, "Create sales order" button, shared schemas | <1% | ✅ yes | nothing |
| 2 | Code review of the merged code (ERP rules + security) | — | ✅ yes | nothing |
| 3 | Accounts part 2: customer receipts, receivables ledger + outstanding | ~6% | ✅ yes | nothing (defaults approved) |
| 4 | Sales Invoice + Delivery Challan PDFs | ~1% | ✅ yes | nothing |
| 5 | Dark mode switch | ~1% | ✅ yes | nothing |
| 6 | Notifications: which emails / WhatsApp / SMS to send, templates, background job | ~2% | ⚠️ email part only | **owner:** WhatsApp + SMS provider; ZeptoMail account + domain |
| 7 | Dashboards per role | ~3% | ❌ | **owner:** approve the tiles for each role |
| 8 | Cipherverse master admin + user-wise subscription payments | ~4% | ❌ | **owner:** answer the open questions |
| 9 | Bins (rack / shelf inside a warehouse) | ~1% | ❌ | **owner:** approve the bin fields |
| 10 | Deploy: VPS, domain, SSL, backups | ~5% | ❌ | **owner:** VPS + domain |
| 11 | Marketing website (Astro) | ~3% | ❌ | built last, after the app screens are final |
| — | **Total remaining** | **~18%** | | |
| Later | Mobile app | — | — | after launch |

Shares are estimates of the whole project. Items 7 and 8 were added on 2026-12-14, which raised the remaining share from ~15% to ~18%.

**Suggested order:** 1 → 2 → 3 → 4 → 5 → 6 (email) → 7 → 8 → 9 → 10 → 11. Items 7–10 move up as soon as the owner answers their questions.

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
The supplier side (payments, TDS, ledger, outstanding, GST/TDS report) is done. The customer side mirrors it. Defaults are approved in Accounts + Projects (SecondBrain `projects/SmallERP/decisions/2026-12-11-accounts-projects.md`).
- **Receipt (RCP):** money received from a customer against one or many sales invoices, with part payments, advances kept on account and over-allocation blocked. A posted receipt is never edited (cancel and re-enter). Number `RCP-MMYY-NNNN`.
- **Customer TDS** deducted by the customer on a receipt.
- **Receivables ledger + outstanding** with ageing, the same as the payables screens.
- **Invoice paid amount / balance** shown on the invoice. An invoice can't be cancelled while a receipt is allocated to it.
- Layers: db schema + migration → shared Zod → API → web → tests (tenant leaks, allocation rules, cancel rules).

### 4. Sales Invoice + Delivery Challan PDFs (~1%) — can start now
- The print engine from the Purchase Order PDF is reused (`apps/api/src/core/pdf/`): one template plus one route each, with the company logo, watermarks for draft and cancelled, and amount in words on the invoice.
- New permissions `sales.invoice.print` and `sales.challan.print`, and a print button on both view screens.
- Later, the invoice PDF becomes the email attachment (item 6).

### 5. Dark mode (~1%) — can start now
- The dark colours already exist (`apps/web/src/index.css`, `.dark` block). Nothing turns them on yet.
- Add a Light / Dark / System switch in the user menu, saved per browser and applied before the page shows (no white flash).
- Check every screen in dark: DataTable, forms, pipeline board, the stock badge and the sidebar logo.

### 6. Notifications (~2%) — email part can start
- **Email provider is done:** ZeptoMail (Zoho), `app.email` in `apps/api/src/core/email/`, merged 2026-12-14. Nothing sends email yet.
- **To build:** a BullMQ worker process, the list of emails with their templates (for example invoice sent with the PDF attached, payment reminder, password reset, trial ending), a send log, and retry for "try later" failures.
- **Owner:** create the ZeptoMail account, verify the sending domain (SPF + DKIM, needs the domain from item 10), and put the token in `.env`. Choose the WhatsApp provider and the SMS provider.

### 7. Dashboards per role (~3%) — design first
- The home page shows different tiles to different people, and only data the user's role may view. An example to approve:
  - **Owner / Admin:** sales and purchase this month, receivables and payables outstanding, low stock, pending orders.
  - **Store / Inventory:** stock on hand, low stock, today's GRNs and challans, transfers.
  - **Sales staff:** my quotations, open orders, follow-ups due, pipeline.
  - **Production:** today's production entries, RM stock.
- Built with shadcn cards and the shared chart rules. Every number comes from an API that checks permission and company.
- **Owner:** approve the tiles for each role.

### 8. Cipherverse master admin + user-wise payments (~4%) — waiting on the owner
- A platform panel for the Cipherverse team only. It manages every organization using the app (sign-up date, trial / active / grace / expired / suspended, users and seats, last logins, audit) and the subscription payments they make.
- Payments are **per user seat**: the price comes from the active-user count (pricing (SecondBrain `projects/SmallERP/decisions/2026-12-09-pricing.md`)). Payments are received outside the app (UPI / bank) and entered by hand by the team, because a payment gateway is out of scope.
- Full design: subscription billing proposal (SecondBrain `projects/SmallERP/active/subscription-billing.md`).
- **Owner questions:** grace days, expired = read-only or blocked, when the setup fee is charged, mid-month seat price rule, billing date, receipt PDF + number series, payment modes, whether the admin sees business data or only counts, separate login or a platform role, refund rule.

### 9. Bins (~1%) — waiting on the owner
- Rack or shelf locations inside a warehouse, with an optional bin on stock lines (GRN, challan, adjustment, transfer). Stock on hand is shown per bin.
- **Owner:** approve the bin fields (code, name, warehouse, active; anything else?) and whether a bin is required or optional.

### 10. Deploy (~5%) — waiting on the owner
- Own VPS with Docker Compose (API, web, worker, Postgres, Redis), Nginx + Let's Encrypt, `TRUST_PROXY=1`, `client_max_body_size` ≥ 5 MB (Excel import), Playwright Chromium in the API image, and daily backups of the database and the files folder.
- Follow the `deploy-webappserver` skill and SecondBrain `brain/Gotchas.md` before starting.
- **Owner:** which VPS and which domain (the domain also unlocks ZeptoMail sending).

### 11. Marketing website (~3%) — built last
- Astro site in `apps/site`: product, features, pricing (from the pricing decision), contact. It uses real screenshots, so it waits until the app screens are final.

---

## Waiting on the owner (all questions in one place)
1. WhatsApp provider and SMS provider (email = ZeptoMail, decided 2026-12-14).
2. ZeptoMail account + verified sender domain.
3. Tiles for each role's dashboard.
4. Master admin + billing questions (item 8).
5. Bin fields.
6. VPS + domain for go-live.
7. Move the Projects files from `modules/masters/project` to `modules/projects/project` (folder rule)? yes / no
8. Small confirmations under "Owner" in Improvements (SecondBrain `projects/SmallERP/Improvements.md`) (all built with a default, so nothing is blocked).

## Known follow-ups (small, from the 2026-12-12 merge)
- The Excel customer / supplier import doesn't include the new opening balance and TDS % fields (they get defaults) — owner decision.
- A dev database that ran a feature branch's own migration numbers must be reset before `db:migrate`.
- PDF tests need `corepack pnpm --filter @erp/api exec playwright install chromium --only-shell` on a new machine.

## How to run it on this PC
- Start Docker Desktop, then `corepack pnpm dev` in `D:\cipherverse\small_erp` (API on port **3002**, because 3001 is the FreeLLMAPI container; set in `apps/api/.env`).
- After every pull: `corepack pnpm --filter @erp/api db:migrate`.
- Open http://localhost:5174. A forgotten password: `corepack pnpm --filter @erp/api admin:reset-password <email>`.

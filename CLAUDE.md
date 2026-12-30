---
project: SmallERP
---

# Small ERP — rules for Claude

A multi-organization small ERP. Read these before any work:

1. [`README.md`](README.md): **what** we build (37 Basic ERP features) and what is **not** in scope.
2. [`docs/TECH-STACK.md`](docs/TECH-STACK.md): the **fixed** stack. Use nothing outside it.
3. [`docs/FOLDER_STRUCTURE.md`](docs/FOLDER_STRUCTURE.md): where every file goes.
   [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md): how to run it. Before every commit, run `corepack pnpm check`.
4. SecondBrain: `D:\cipherverse\SecondBrain\projects\SmallERP\Status.md`, then `Index.md`. Durable decisions and gotchas go there, not in this repo.

## Hard rules

- **Product name:** users see **SAKH** (domain sakh.in) on every screen, email and invoice, never "Small ERP". Internal names stay `small_erp` / `small-erp`: folders, database, Docker, cookies, browser storage keys.
- **Scope:** only Basic ERP features from the README. If a request touches Big / Custom ERP or a removed feature, stop and ask. Use the `erp-scope-checker` agent when unsure.
- **Stack lock:** no new library, framework or outside service without the owner's approval. If approved, add it to `TECH-STACK.md` and its change log in the same commit.
- **Multi-tenant:** every business table has `company_id`. Every query is scoped by the logged-in user's company. Never trust a `company_id` sent from the browser. Use the `multi-tenant-rules` skill.
- **Stock:** every stock change goes through the stock ledger inside one database transaction. **Negative stock is blocked.** Quantity only, with no valuation for now. Use the `stock-movement` skill.
- **Document numbers:** `PPP-MMYY-NNNN` for every document (company-set prefix per type, monthly reset, blocked at 9999). Use the `document-numbering` skill.
- **UI:** shadcn/ui components first, with **shadcn default spacing**. Don't add custom padding or margins, and don't restyle per screen. Every list uses the shared `DataTable` (TanStack Table). Build a custom component only when shadcn has none.
- **Fixed lists live in the backend:** item type (RM / FG / Scrap) and other fixed dropdowns come from backend constants. Users cannot add values.
- **Permissions:** every API route checks the user's permission. Roles and reports are built in, so don't list them as features.
- **Marketing site:** `apps/site` (Astro, built 2026-12-30 on the owner's request). Few, plain words for small businesses. Display only. Prices come from `@erp/shared`, never typed by hand. Never mention a setup fee. Its look and words follow [`docs/brand/BRAND.md`](docs/brand/BRAND.md) (logo, colours, type). The site owns `/`, `/features`, `/pricing`, `/contact`, `/privacy`, `/terms` and `/refunds`; the app's dashboard is `/dashboard`.
- **Layer order:** db schema → shared Zod → api → web → tests. Use the `new-erp-module` skill for any new master or document.
- **No guessing:** if a business rule isn't written in the README, a skill or SecondBrain, ask the owner. Don't invent it.

## Who does what

| Work | Agent |
|---|---|
| Planning and splitting big work | `manager` (user level) |
| Core and shared code (`core/`, stock ledger, tenant, auth) | `sr-coder` (user level) |
| Simple, isolated CRUD screens that follow an existing feature | `jr-coder` (user level) |
| Is this Basic or Big / Custom ERP? | `erp-scope-checker` (project) |
| ERP tests (tenant leaks, stock posting, e2e) | `erp-tester` (project), alongside `tester` (user level) |
| Stock tests: does stock go up and down correctly? | `stock-tester` (project) |
| ERP review (tenant, stock, scope, stack) | `erp-reviewer` (project), alongside `bug-finder`, `security-scanner`, `feature-security-auditor` (user level) |

## Git

- Work on a branch (`feat/…`, `fix/…`, `docs/…`), never on `main`.
- Commit at every working checkpoint. Push only when asked.
- The last line of the commit body is `By: <coder name>`, asked once per session.

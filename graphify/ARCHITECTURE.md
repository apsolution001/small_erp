# Small ERP — Architecture Map (for the graph)

Curated companion to `graphify-out/graph.json`. Source of truth for the graph topology.
See `docs/FOLDER_STRUCTURE.md`, `docs/TECH-STACK.md` and `AGENTS.md` for rules.

## 1. Monorepo topology

```mermaid
flowchart LR
  subgraph Web["apps/web — React + Vite"]
    W1[core/ api, auth, forms, layout, permissions]
    W2[modules/&lt;module&gt;/&lt;feature&gt;]
    W3[components/ui + components/data-table]
    W1 --- W2
    W3 --- W2
  end

  subgraph Shared["packages/shared — Zod schemas + types"]
    S1[api/]
    S2[masters, crm, sales, purchase, inventory, accounts, production, settings, imports]
  end

  subgraph Api["apps/api — Fastify"]
    A1[core/ auth, tenant, permissions, audit, stock, numbering, pdf, excel, import, email]
    A2[modules/&lt;module&gt;/&lt;feature&gt;]
    A3[db/schema + drizzle/]
    A1 --- A2 --- A3
  end

  W2 --> S2
  A2 --> S2
  W2 -->|HTTP /api| A2
  A2 -->|withTenant + RLS| PG[(PostgreSQL 17)]
  A1 -->|app.company_id| PG
  A1 --> Redis[(Redis)]
```

Dependency direction is one-way: `db schema → shared Zod → api → web → tests`.

## 2. Layers

```mermaid
flowchart TB
  subgraph WebApp[web]
    routes[&lt;feature&gt;.routes.tsx] --> pages[List / Form / View Page]
    pages --> hooks[&lt;feature&gt;.api.ts hooks]
    pages --> dt[DataTable / forms / Can]
  end
  subgraph SharedPkg[packages/shared]
    zod[Zod schemas + fixed lists + permissions]
  end
  subgraph ApiApp[api]
    routesA[&lt;feature&gt;.routes.ts\nconfig.access + Zod] --> svc[&lt;feature&gt;.service.ts]
    svc --> tx[withTenant transaction]
    tx --> repo[&lt;feature&gt;.repo.ts]
    repo --> drizzle[drizzle-orm]
    svc --> audit[writeAudit]
    svc --> stock[stock ledger]
    svc --> num[document numbering]
  end
  hooks --> routesA
  hooks --> zod
  routesA --> zod
  repo --> pg[(Postgres RLS)]
```

Every feature folder has the same four files: `*.routes.ts`, `*.service.ts`, `*.repo.ts`, `*.test.ts`.
Services run in **one** `withTenant(...)` transaction; the transaction sets `app.company_id` and the
RLS role, so multi-tenant isolation is enforced by both the query and Postgres.

## 3. Request flow (authenticated, tenant-scoped)

```mermaid
sequenceDiagram
  participant B as Browser (React Query)
  participant F as Fastify app.ts
  participant P as auth.plugin + permissions/access
  participant R as route (config.access)
  participant S as service
  participant T as withTenant(tx)
  participant D as repo (Drizzle)
  participant DB as Postgres (RLS)

  B->>F: /api/... (session cookie)
  F->>P: resolve Session → AuthContext {user, company, role, permissions}
  P->>R: default-deny access hook
  R->>R: Zod validate
  R->>S: ServiceContext + input
  S->>T: withTenant(ctx, fn)
  T->>DB: BEGIN; set app.company_id
  S->>D: query/repo(tx)
  D->>DB: SQL always filtered by company_id
  S->>DB: writeAudit(tx, ...)
  T->>DB: COMMIT
  S-->>B: JSON / CSV / PDF bytes
```

## 4. Stock and document flow

```mermaid
flowchart LR
  GRN[GRN] -->|+ qty| LEDGER[(stock_ledger)]
  OP[Opening Stock] -->|+ qty| LEDGER
  ADJ[Stock Adjustment] -->|± qty| LEDGER
  TR[Stock Transfer] -->|out / in| LEDGER
  DC[Delivery Challan] -->|− qty| LEDGER
  SI[Sales Invoice] -->|− qty| LEDGER
  PR[Purchase Return] -->|− qty| LEDGER
  SR[Sales Return] -->|+ qty| LEDGER
  DPE[Daily Production Entry] -->|RM −, FG +, Scrap +| LEDGER
  LEDGER -->|block negative stock| ERR[AppError]
  NUM[document numbering PPP-MMYY-NNNN] -.-> GRN & ADJ & TR & DC & SI & PR & SR & DPE
```

Every quantity change goes through the stock ledger inside the same DB transaction; negative stock is
blocked and quantities carry no valuation.

## 5. Modules

| Module | Features |
|---|---|
| `masters` | company, customer, supplier, item, uom, warehouse, payment-term |
| `settings` | users, roles |
| `crm` | lead, contact, follow-up, opportunity |
| `sales` | quotation, sales-order, delivery-challan, sales-invoice, sales-return |
| `purchase` | purchase-order, grn, purchase-bill, purchase-return |
| `inventory` | opening-stock, stock-ledger, stock-adjustment, reorder-alert, stock-transfer, bin |
| `accounts` | ledger, receipt, payment, outstanding, gst-tds |
| `production` | daily-production |
| `projects` | project |
| `imports` | shared Excel import pipeline (importers live in their feature folder) |

Each module exists in three places with the same folder names:
`apps/api/src/modules/`, `packages/shared/src/`, `apps/web/src/modules/`.

## 6. Most connected hubs (from the generated graph)

| Rank | Node | Edges | Role |
|---|---|---|---|
| 1 | `withTenant()` | 332 | tenant-scoped transaction wrapper |
| 2 | `Button()` | 202 | shadcn UI primitive |
| 3 | `AppError` | 187 | shared error type |
| 4 | `PageHeader()` | 185 | page layout primitive |
| 5 | `writeAudit()` | 173 | audit row inside same tx |
| 7 | `ServerFormErrors` | 155 | API → form field errors |
| 11 | `Can()` | 139 | permission gate in UI |
| 14 | `TenantTx` | 116 | Drizzle tx type used by repos |
| 15 | `fastify` | 130 | API framework |
| 13 | `drizzle-orm` | 133 | DB access |

These hubs are the shared code in `core/` on both ends — changes there ripple widest.

## 7. Cross-cutting core (`apps/api/src/core/`)

`config/env` · `http/` (errors, validation, security, origin check, rate limit, request id) ·
`health/` · `auth/` (Better Auth sessions, login throttle, sessions, password) ·
`permissions/` (default-deny `access.plugin`, `default-roles`) · `tenant/` (`with-tenant`, `request-scope`) ·
`audit/` · `list/` (shared paging/search/sort) · `masters/` (`next-code`, active references) ·
`export/` (CSV) · `stock/` (`stock.repo.ts`, `stock.service.ts`, `quantity.ts`, `stock-shortage.ts`) ·
`numbering/` (document numbers) · `pdf/` (Playwright Chromium templates) · `excel/` (guards, sheet reader) ·
`email/` (ZeptoMail) · `import/` (preview + all-or-nothing import) · `redis` · `testing`.

Stock callers: `inventory/opening-stock`, `inventory/adjustment`, `inventory/stock-transfer`,
`purchase/receipt` (GRN), `purchase/return`, `sales/delivery-challan`, `sales/sales-invoice`,
`sales/sales-return`, `production/daily-production`. `purchase/order` and `sales/sales-order` read
stock only (`stock-shortage`).

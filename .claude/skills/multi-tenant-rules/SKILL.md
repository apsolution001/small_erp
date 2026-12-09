---
name: multi-tenant-rules
description: How company (organization) isolation works in small_erp across database, API, files, jobs and tests. Use whenever you create or change a table, a query, an API route, a file upload/download, a background job, or a test in small_erp.
---

# Multi-tenant rules

Small ERP is one app shared by many organizations. **One company = one organization.** A user belongs to exactly one company. One company must never see, change or count another's data.

**Model (fixed):** one PostgreSQL database. Every business table has `company_id`. PostgreSQL Row-Level Security (RLS) is the second safety net.

## Database

- Every business table has `company_id uuid NOT NULL` referencing `companies.id`, with an index.
- **Unique keys include `company_id`**, for example `unique(company_id, code)` for item code or invoice number.
- Foreign keys between business tables point to rows of the **same company**. The service checks this when it links records (an invoice's customer must belong to the invoice's company).
- Every business table gets an RLS policy that limits rows to `current_setting('app.company_id')`. The API sets it per request inside the transaction.
- Global tables without `company_id` are only: `companies`, auth tables, and fixed backend lists (when stored in the DB).

## API

- `company_id` comes **only** from the logged-in session (`core/tenant`). Never read it from the body, query, params or headers.
- Zod schemas in `packages/shared` **do not contain** `company_id`. The repo adds it.
- Every repo function takes the tenant context and filters by `company_id`, including get by id, update and delete. A row from another company means **404**, not 403 (don't reveal that it exists).
- Counts, totals, dashboards and reports filter by `company_id` too.

## Files

- Stored at `/data/files/<companyId>/...`.
- Downloads go through the API, which checks the session's company owns the file. There are no direct links.

## Background jobs (BullMQ)

- Every job payload carries `companyId`, set by the API from the session. The worker sets the same tenant context before any query.

## Tests (required for every feature)

- Two seeded companies, A and B. B can't list, get, update, delete or download A's rows.
- Sending A's `company_id` in a body as B has no effect.
- The same code or number works in both companies.

## Review checklist

- [ ] New table: `company_id NOT NULL` + index + RLS policy + company-scoped unique keys
- [ ] Every query filters by the session company (search for repo functions without it)
- [ ] No `company_id` in Zod input schemas or request handling
- [ ] Linked records are checked to belong to the same company
- [ ] File paths and job payloads carry the company
- [ ] Cross-company tests exist and pass

## How it is implemented (Wave 0, 2026-12-09)

- **Tenant transaction:** `withTenant(db, scope.companyId, async (t) => …)` in `apps/api/src/core/tenant/with-tenant.ts`. In one transaction it runs `set_config('app.company_id', <company>, true)` and `set_config('role', 'small_erp_app', true)`. Both are transaction-local, so a pooled connection never carries a company into the next request.
- **Why the role switch:** the API connects as the table owner (a superuser in dev). Owners and superusers skip RLS, even with `FORCE`. `small_erp_app` (migration 0001) has no superuser or BYPASSRLS right, so the policies always apply inside `withTenant`.
- **Policies:** every company table gets `ENABLE` + `FORCE ROW LEVEL SECURITY` and `USING / WITH CHECK (company_id = app_current_company())`. `app_current_company()` reads the setting; unset → NULL → no rows. A child table without `company_id` checks through its parent (`role_permissions` via `roles`). See `drizzle/0003_tenant_security_and_role_backfill.sql`.
- **Repos take a `TenantTx`** (`{ tx, companyId }`), so they cannot run outside a tenant, and they still filter by `t.companyId`.
- **Global tables:** `companies` and the Better Auth tables (`user`, `session`, `account`, `verification`) have no RLS. Queries on `user` filter by `company_id` by hand.
- **`company_id` source:** `scopeOf(request).companyId` (from the session) only.
- **Audit trail:** `audit_log` has RLS too. A company reads only its own rows. Inserts must match the current tenant. Rows without a company (a login for an unknown email) can only be written by `withoutTenant`.
- **Foreign keys skip RLS** (PostgreSQL rule). A service must check that a linked record belongs to the company with `assertActiveReferences` (`core/masters/active-reference.ts`), which loads the record inside the tenant.
- **New company table checklist:** Drizzle table → `db:generate` → custom migration (`drizzle-kit generate --custom`) with ENABLE + FORCE + the policy. Then add a cross-company test like `core/tenant/tenant-security.test.ts`.

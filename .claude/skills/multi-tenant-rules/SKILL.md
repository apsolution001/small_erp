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

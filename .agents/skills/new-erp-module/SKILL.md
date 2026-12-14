---
name: new-erp-module
description: Step-by-step checklist and file layout for adding a new master (customer, item, warehouse …) or document (quotation, PO, GRN, invoice …) to small_erp. Use whenever you start building any new feature or screen in small_erp.
---

# New ERP module / feature

## 0. Before any code

- [ ] Run the **`erp-scope-checker`** agent. Continue only when the verdict is **BASIC**.
- [ ] Find the feature in `README.md` and the module and feature folder names in `docs/FOLDER_STRUCTURE.md`. A new name means adding a row there.
- [ ] List every business rule you need. Any rule not written in the README, a skill or SecondBrain → **ask the owner**.
- [ ] Work on a branch: `feat/<module>-<feature>`.

## 1. Database: `apps/api/src/db/schema/<module>.ts`

- [ ] Table with `id`, `company_id`, business columns, `created_at/by`, `updated_at/by`.
- [ ] Unique keys include `company_id`. Add the RLS policy (see `multi-tenant-rules`).
- [ ] Money and quantity columns are `numeric`. Fixed lists use backend enum constants.
- [ ] Documents: a header table + a lines table (lines carry `company_id` too).
- [ ] Generate the migration with drizzle-kit. Never hand-edit generated files.

## 2. Shared schema: `packages/shared/src/<module>/<feature>.ts`

- [ ] Zod schemas for create and update (no `company_id`, no server-set fields), plus inferred types.
- [ ] Both the API and the web form import from here. Never duplicate validation.

## 3. API: `apps/api/src/modules/<module>/<feature>/`

- [ ] `<feature>.repo.ts`: Drizzle queries, **always scoped by the session company**.
- [ ] `<feature>.service.ts`: business rules and transactions. Stock-changing documents use the core stock service (`stock-movement`).
- [ ] `<feature>.routes.ts`: auth → permission check → Zod validation → service. Nothing else.
- [ ] Standard routes: `GET /` (paged list + search + filters), `GET /:id`, `POST /`, `PATCH /:id`, `DELETE /:id` or cancel for documents.
- [ ] Documents get their number from the core numbering service, format `PPP-MMYY-NNNN` (see the `document-numbering` skill).

## 4. Web: `apps/web/src/modules/<module>/<feature>/`

- [ ] `<feature>.api.ts`: TanStack Query hooks (list, get, create, update, delete).
- [ ] `<Feature>ListPage.tsx`: the shared `DataTable` (TanStack Table) with search, filters and server-side paging. Only define the columns.
- [ ] `<Feature>FormPage.tsx`: create and edit with TanStack Form + the shared Zod schema. Fixed dropdowns come from the backend.
- [ ] `<Feature>ViewPage.tsx`: read-only view (documents: print PDF, and next-step actions such as "Create Invoice" from a challan).
- [ ] Hide actions the user has no permission for. The API still enforces them.
- [ ] shadcn/ui components with default spacing. No custom padding, margins or one-off styling.
- [ ] Keep it basic and easy: no extra fields or steps beyond the README.

## 5. Tests

- [ ] `<feature>.test.ts` (Vitest, real test DB): CRUD, validation, permission denial, **cross-company isolation**, stock posting and rollback when relevant.
- [ ] `apps/web/e2e/<module>/<feature>.spec.ts` (Playwright): the main user flow.
- [ ] Run the `erp-tester` agent, then the `erp-reviewer` agent plus user-level `bug-finder` and `security-scanner`.

## 6. Finish

- [ ] Lint, type-check, tests and build pass. Commit with a `By:` line.
- [ ] Update SecondBrain `projects/SmallERP/Status.md` if the state changed.

/**
 * Every Drizzle table, re-exported from one file per module (`masters.ts`, `sales.ts`, …), so the
 * client, drizzle-kit and the relational query API all see the full schema.
 *
 * Empty until the first module lands. Every business table follows the `multi-tenant-rules` skill:
 * `company_id NOT NULL` + index, company-scoped unique keys and a Row-Level Security policy.
 */
export {};

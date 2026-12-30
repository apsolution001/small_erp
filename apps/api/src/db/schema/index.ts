/**
 * Every Drizzle table, re-exported from one file per module (`masters.ts`, `sales.ts`, …), so the
 * client, drizzle-kit and the relational query API all see the full schema.
 *
 * Every business table follows the `multi-tenant-rules` skill: `company_id NOT NULL` + index,
 * company-scoped unique keys and a Row-Level Security policy. `companies` (the tenant root) and the
 * auth tables are the global exceptions.
 */
export * from './audit.js';
export * from './auth.js';
export * from './companies.js';
export * from './masters.js';
export * from './settings.js';
export * from './crm.js';
export * from './documents.js';
export * from './stock.js';
export * from './inventory.js';
export * from './purchase.js';
export * from './production.js';
export * from './sales.js';
export * from './invoice-emails.js';
export * from './low-stock-emails.js';
export * from './email-usage.js';
export * from './projects.js';
export * from './accounts.js';
export * from './dashboard.js';
export * from './platform.js';
export * from './billing.js';
export * from './billing-gateway.js';
export * from './signup.js';
export * from './password-reset.js';
export * from './announcements.js';
export * from './platform-settings.js';

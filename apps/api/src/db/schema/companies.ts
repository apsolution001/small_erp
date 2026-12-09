/**
 * The tenant root: one row per organization using the app. Every business table points here with
 * `company_id` (multi-tenant-rules skill); this table itself has no `company_id`.
 */
import { pgTable, text } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn } from './columns.js';

export const companies = pgTable('companies', {
  id: idColumn(),
  name: text('name').notNull(),
  ...auditTimestamps(),
});

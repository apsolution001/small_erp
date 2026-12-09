/**
 * Masters (README: Company, Customer, Supplier, Item, UOM, Warehouse, Payment Terms).
 *
 * The UOM table is the reference every master copies:
 * - `company_id` NOT NULL + index, RLS policy in a migration (multi-tenant-rules skill);
 * - the code is unique per company regardless of case (`lower(code)` unique index; the shared
 *   schema also upper-cases it);
 * - every searched column has a trigram GIN index (list search uses ILIKE '%q%');
 * - `is_active`: inactive = "do not use for new work"; never deleted once used;
 * - `created_by` / `updated_by` point to the user; the full history is in `audit_log`.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';

export const uoms = pgTable(
  'uoms',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    decimals: smallint('decimals').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('uoms_company_id_idx').on(t.companyId),
    uniqueIndex('uoms_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('uoms_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('uoms_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check('uoms_decimals_ck', sql`${t.decimals} between 0 and 3`),
  ],
);

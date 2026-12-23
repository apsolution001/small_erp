/**
 * Production (owner-approved 2026-12-09, `daily-production-entry` skill): the Daily Production
 * Entry. No BOM, work order or job card (Big / Custom ERP).
 *
 * One header per entry (date, optional shift, RM warehouse, FG warehouse, remarks = `notes`) and
 * one lines table for its three sections, told apart by `kind`, which is also the item type the
 * section accepts: FG (finished goods made, stock IN to the FG warehouse), RM (raw material used,
 * stock OUT of the RM warehouse) and SCRAP (scrap generated, stock IN to the FG warehouse). Same
 * DRAFT → POSTED → CANCELLED life as every document (`documentColumns`), number `PRD-MMYY-NNNN`.
 * Stock is never stored here: posting writes `stock_ledger` through the core stock service.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';
import { items, shifts, warehouses } from './masters.js';
import { binColumn, documentColumns } from './documents.js';

export const productionEntries = pgTable(
  'production_entries',
  {
    ...documentColumns(),
    /** From the Shift master; null = none. */
    shiftId: uuid('shift_id').references(() => shifts.id),
    /** Raw material is taken OUT of this warehouse. */
    rmWarehouseId: uuid('rm_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** Finished goods and scrap go IN to this warehouse. */
    fgWarehouseId: uuid('fg_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
  },
  (t) => [
    uniqueIndex('production_entries_company_number_uq').on(t.companyId, t.number),
    index('production_entries_company_date_idx').on(t.companyId, t.documentDate),
    index('production_entries_shift_id_idx').on(t.shiftId),
    check('production_entries_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
  ],
);

export const productionEntryLines = pgTable(
  'production_entry_lines',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => productionEntries.id, { onDelete: 'cascade' }),
    /** FG / RM / SCRAP: the section, and the item type its items must have. */
    kind: text('kind').notNull(),
    /** 1…n within its section. */
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    /** Bin in the section's warehouse (RM → RM warehouse, FG / SCRAP → FG warehouse). */
    binId: binColumn(),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('production_entry_lines_doc_kind_line_uq').on(t.documentId, t.kind, t.lineNo),
    // The list's item filter ("entries with this item") and the company index.
    index('production_entry_lines_company_item_idx').on(t.companyId, t.itemId),
    check('production_entry_lines_qty_ck', sql`${t.qty} > 0`),
    check('production_entry_lines_kind_ck', sql`${t.kind} in ('FG', 'RM', 'SCRAP')`),
  ],
);

/** A named set of items to start a new entry from (owner, 2026-12-23). No quantities, no stock. */
export const productionTemplates = pgTable(
  'production_templates',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    /** Null when the form had no warehouse chosen yet. */
    rmWarehouseId: uuid('rm_warehouse_id').references(() => warehouses.id),
    fgWarehouseId: uuid('fg_warehouse_id').references(() => warehouses.id),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('production_templates_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
  ],
);

export const productionTemplateLines = pgTable(
  'production_template_lines',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    templateId: uuid('template_id')
      .notNull()
      .references(() => productionTemplates.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** 1…n within its section. */
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
  },
  (t) => [
    uniqueIndex('production_template_lines_template_kind_item_uq').on(
      t.templateId,
      t.kind,
      t.itemId,
    ),
    index('production_template_lines_company_id_idx').on(t.companyId),
    check('production_template_lines_kind_ck', sql`${t.kind} in ('FG', 'RM', 'SCRAP')`),
  ],
);

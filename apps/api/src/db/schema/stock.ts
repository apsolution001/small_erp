/**
 * Core engines (stock-movement and document-numbering skills).
 *
 * - `stock_ledger`: one row per stock change (IN or OUT), written in the same transaction as the
 *   document that causes it. Quantity only (owner decision: no valuation yet).
 * - `stock_balances`: stock on hand per company + item + warehouse (+ bin when the warehouse uses
 *   bins; bin is NULL otherwise), updated in the SAME transaction
 *   as the ledger rows. It is the row the stock service locks (`FOR UPDATE`) to check stock, and its
 *   CHECK constraint makes negative stock impossible even if code forgets (owner: negative stock is
 *   blocked). The ledger stays the source of truth; the balance must always equal its sum.
 * - `document_series`: the last number used per company + document type + month (`PPP-MMYY-NNNN`,
 *   0000–9999, monthly reset, MMYY from the document date).
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { idColumn } from './columns.js';
import { companies } from './companies.js';
import { bins, items, warehouses } from './masters.js';

export const stockLedger = pgTable(
  'stock_ledger',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** Set exactly when the warehouse uses bins (stock service rule). */
    binId: uuid('bin_id').references(() => bins.id),
    qtyIn: numeric('qty_in', { precision: 15, scale: 3 }).notNull().default('0'),
    qtyOut: numeric('qty_out', { precision: 15, scale: 3 }).notNull().default('0'),
    /** `DocumentType` key from the shared contract (goodsReceipt, deliveryChallan, …). */
    documentType: text('document_type').notNull(),
    documentId: uuid('document_id').notNull(),
    documentLineId: uuid('document_line_id'),
    /** The document date (stock reports by date use it, not the save time). */
    postingDate: date('posting_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('stock_ledger_company_item_wh_idx').on(t.companyId, t.itemId, t.warehouseId),
    index('stock_ledger_document_idx').on(t.companyId, t.documentType, t.documentId),
    index('stock_ledger_company_date_idx').on(t.companyId, t.postingDate),
    index('stock_ledger_bin_idx').on(t.binId),
    foreignKey({
      name: 'stock_ledger_bin_warehouse_fk',
      columns: [t.binId, t.warehouseId],
      foreignColumns: [bins.id, bins.warehouseId],
    }),
    check(
      'stock_ledger_one_direction_ck',
      sql`(${t.qtyIn} > 0 and ${t.qtyOut} = 0) or (${t.qtyOut} > 0 and ${t.qtyIn} = 0)`,
    ),
  ],
);

export const stockBalances = pgTable(
  'stock_balances',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** Null in a warehouse without bins. */
    binId: uuid('bin_id').references(() => bins.id),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One row per company + item + warehouse + bin; a NULL bin counts as one value, so a warehouse
    // without bins still has exactly one row per item.
    unique('stock_balances_key_uq')
      .on(t.companyId, t.itemId, t.warehouseId, t.binId)
      .nullsNotDistinct(),
    index('stock_balances_company_item_idx').on(t.companyId, t.itemId),
    index('stock_balances_bin_idx').on(t.binId),
    foreignKey({
      name: 'stock_balances_bin_warehouse_fk',
      columns: [t.binId, t.warehouseId],
      foreignColumns: [bins.id, bins.warehouseId],
    }),
    check('stock_balances_not_negative_ck', sql`${t.qty} >= 0`),
  ],
);

export const documentSeries = pgTable(
  'document_series',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentType: text('document_type').notNull(),
    /** `MMYY` of the document date. */
    periodMmyy: text('period_mmyy').notNull(),
    lastNo: integer('last_no').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.documentType, t.periodMmyy] }),
    check('document_series_last_no_ck', sql`${t.lastNo} between 0 and 9999`),
    check('document_series_period_ck', sql`${t.periodMmyy} ~ '^(0[1-9]|1[0-2])[0-9]{2}$'`),
  ],
);

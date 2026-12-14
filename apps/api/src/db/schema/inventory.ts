/**
 * Inventory documents (owner-approved 2026-12-09): Opening Stock (stock IN), Stock Adjustment
 * (IN or OUT, OUT blocked when stock would go negative) and Stock Transfer (OUT of one warehouse,
 * IN to another). Same DRAFT → POSTED → CANCELLED life as
 * purchase documents (see `documentColumns` in documents.ts). Stock Ledger, Stock on Hand and the
 * Low-stock list are reports over `stock_ledger` / `stock_balances` (no tables of their own).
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
import { idColumn } from './columns.js';
import { companies } from './companies.js';
import { items, warehouses } from './masters.js';
import { binColumn, documentColumns } from './documents.js';

export const openingStocks = pgTable(
  'opening_stocks',
  {
    ...documentColumns(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
  },
  (t) => [
    uniqueIndex('opening_stocks_company_number_uq').on(t.companyId, t.number),
    index('opening_stocks_company_date_idx').on(t.companyId, t.documentDate),
    check('opening_stocks_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
  ],
);

export const openingStockLines = pgTable(
  'opening_stock_lines',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => openingStocks.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    binId: binColumn(),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('opening_stock_lines_doc_line_uq').on(t.documentId, t.lineNo),
    check('opening_stock_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

export const stockAdjustments = pgTable(
  'stock_adjustments',
  {
    ...documentColumns(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    reason: text('reason').notNull(),
  },
  (t) => [
    uniqueIndex('stock_adjustments_company_number_uq').on(t.companyId, t.number),
    index('stock_adjustments_company_date_idx').on(t.companyId, t.documentDate),
    check('stock_adjustments_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
    check(
      'stock_adjustments_reason_ck',
      sql`${t.reason} in ('DAMAGE', 'COUNT_DIFFERENCE', 'EXPIRED', 'OTHER')`,
    ),
  ],
);

export const stockAdjustmentLines = pgTable(
  'stock_adjustment_lines',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => stockAdjustments.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    binId: binColumn(),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull(),
    /** IN = add to stock, OUT = remove. */
    direction: text('direction').notNull(),
  },
  (t) => [
    uniqueIndex('stock_adjustment_lines_doc_line_uq').on(t.documentId, t.lineNo),
    check('stock_adjustment_lines_qty_ck', sql`${t.qty} > 0`),
    check('stock_adjustment_lines_direction_ck', sql`${t.direction} in ('IN', 'OUT')`),
  ],
);

/**
 * Stock Transfer (stock-movement skill): each line moves its quantity OUT of `from_warehouse_id`
 * (+ `from_bin_id`) and IN to `to_warehouse_id` (+ `to_bin_id`) when posted (two ledger rows per
 * line, one transaction). The two warehouses may be the same only for a bin-to-bin move inside a
 * warehouse that uses bins (the service checks it; the bins must differ). Quantity only.
 */
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    ...documentColumns(),
    fromWarehouseId: uuid('from_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: uuid('to_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
  },
  (t) => [
    uniqueIndex('stock_transfers_company_number_uq').on(t.companyId, t.number),
    index('stock_transfers_company_date_idx').on(t.companyId, t.documentDate),
    check('stock_transfers_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
  ],
);

export const stockTransferLines = pgTable(
  'stock_transfer_lines',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    /** Bin in the FROM warehouse (when it uses bins). */
    fromBinId: binColumn('from_bin_id'),
    /** Bin in the TO warehouse (when it uses bins). */
    toBinId: binColumn('to_bin_id'),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('stock_transfer_lines_doc_line_uq').on(t.documentId, t.lineNo),
    check('stock_transfer_lines_qty_ck', sql`${t.qty} > 0`),
    // Same warehouse = bin-to-bin move: the two bins must differ (the service also checks that
    // the warehouse uses bins, so a move with both bins empty is refused there).
    check(
      'stock_transfer_lines_bins_differ_ck',
      sql`${t.fromBinId} is null or ${t.toBinId} is null or ${t.fromBinId} <> ${t.toBinId}`,
    ),
  ],
);

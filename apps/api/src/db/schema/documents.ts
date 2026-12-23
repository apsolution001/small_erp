/**
 * Column helpers every business document table shares (purchase, sales, inventory, later
 * production): the header columns, the tax totals and priced-line columns of a priced document,
 * the base of a line row and the status check.
 *
 * Every document: DRAFT (editable, no number) → POSTED (number `PPP-MMYY-NNNN` assigned from the
 * document date, stock posted where the document moves stock) → CANCELLED (stock reversed).
 * Money numeric(15,2), quantity numeric(15,3), rates/percent numeric(5,2).
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  integer,
  numeric,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';
import { bins, items, uoms } from './masters.js';

/** Columns every document header has. */
export function documentColumns() {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Null while DRAFT; set when posted. */
    number: text('number'),
    documentDate: date('document_date').notNull(),
    status: text('status').notNull().default('DRAFT'),
    notes: text('notes'),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    postedBy: uuid('posted_by').references(() => user.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => user.id),
  };
}

/** Tax totals of a priced document header (PO, bill, quotation, sales order, invoice). */
export function taxTotals() {
  return {
    /** INTRA = same state (CGST + SGST), INTER = other state (IGST). */
    taxMode: text('tax_mode').notNull(),
    taxableTotal: numeric('taxable_total', { precision: 15, scale: 2 }).notNull().default('0'),
    cgstTotal: numeric('cgst_total', { precision: 15, scale: 2 }).notNull().default('0'),
    sgstTotal: numeric('sgst_total', { precision: 15, scale: 2 }).notNull().default('0'),
    igstTotal: numeric('igst_total', { precision: 15, scale: 2 }).notNull().default('0'),
    grandTotal: numeric('grand_total', { precision: 15, scale: 2 }).notNull().default('0'),
  };
}

/**
 * Columns of a priced line (amounts computed by the API with `core/gst.ts` as `entered_qty` ×
 * `rate`, never `qty` × `rate`).
 */
export function pricedLineColumns() {
  return {
    /** Per `entered_uom_id` (per box for a line entered in boxes). */
    rate: numeric('rate', { precision: 15, scale: 2 }).notNull(),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull(),
    taxableAmount: numeric('taxable_amount', { precision: 15, scale: 2 }).notNull(),
    cgstAmount: numeric('cgst_amount', { precision: 15, scale: 2 }).notNull().default('0'),
    sgstAmount: numeric('sgst_amount', { precision: 15, scale: 2 }).notNull().default('0'),
    igstAmount: numeric('igst_amount', { precision: 15, scale: 2 }).notNull().default('0'),
    lineTotal: numeric('line_total', { precision: 15, scale: 2 }).notNull(),
  };
}

/**
 * Columns every purchase and sales line has; the line goes with its header (`on delete cascade`).
 *
 * `qty` is ALWAYS in the item's main unit: stock, pending, delivered, returned and billed
 * quantities read it. The other three are a snapshot of what the user entered (the item's main or
 * second unit), so changing the item's second unit later never changes a saved document. Every
 * line table adds `lineUnitCheck`.
 */
export function lineBase(documentId: () => AnyPgColumn) {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id').notNull().references(documentId, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    qty: numeric('qty', { precision: 15, scale: 3 }).notNull(),
    /** The quantity as entered, in `entered_uom_id`. */
    enteredQty: numeric('entered_qty', { precision: 15, scale: 3 }).notNull(),
    enteredUomId: uuid('entered_uom_id')
      .notNull()
      .references(() => uoms.id),
    /** Main units in one entered unit; 1 for the main unit. */
    uomFactor: numeric('uom_factor', { precision: 15, scale: 3 }).notNull(),
  };
}

/** `<table>_unit_ck`: the main-unit quantity is exactly the entered quantity × the factor. */
export const lineUnitCheck = (
  table: string,
  t: { qty: AnyPgColumn; enteredQty: AnyPgColumn; uomFactor: AnyPgColumn },
) =>
  check(
    `${table}_unit_ck`,
    sql`${t.enteredQty} > 0 and ${t.uomFactor} > 0 and ${t.qty} = ${t.enteredQty} * ${t.uomFactor}`,
  );

/**
 * The bin of a stock line: required when the line's warehouse uses bins, null otherwise (checked
 * by the API, `core/stock/bin-rules.ts`; the warehouse sits on the header).
 */
export function binColumn(name = 'bin_id') {
  return uuid(name).references(() => bins.id);
}

/** `<table>_status_ck`: the status is one of the document's fixed values. */
export const statusCheck = (table: string, col: unknown, values: readonly string[]) =>
  check(`${table}_status_ck`, sql`${col} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`);

/** `<table>_tax_mode_ck`: INTRA or INTER. */
export const taxModeCheck = (table: string, col: unknown) =>
  check(`${table}_tax_mode_ck`, sql`${col} in ('INTRA', 'INTER')`);

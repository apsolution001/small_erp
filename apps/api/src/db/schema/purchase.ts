/**
 * Purchase (owner-approved 2026-12-09): Purchase Order → Goods Receipt (GRN, stock IN) →
 * Purchase Bill (no stock) → Purchase Return (stock OUT).
 *
 * Every document: DRAFT (editable, no number) → POSTED (number `PPP-MMYY-NNNN` assigned from the
 * document date, stock posted where the document moves stock) → CANCELLED (stock reversed).
 * GST split by state: supplier state = company state → CGST + SGST (half each), else IGST.
 * Money numeric(15,2), quantity numeric(15,3), rates/percent numeric(5,2).
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';
import { items, paymentTerms, suppliers, warehouses } from './masters.js';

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

/** Tax totals of a priced document (PO, bill). */
function taxTotals() {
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

/** Columns of a priced line. */
function pricedLineColumns() {
  return {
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

function lineBase(documentId: () => AnyPgColumn) {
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
  };
}

const statusCheck = (table: string, col: unknown, values: string[]) =>
  check(`${table}_status_ck`, sql`${col} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`);

// ---------- purchase order ----------

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    ...documentColumns(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    expectedDate: date('expected_date'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    ...taxTotals(),
  },
  (t) => [
    uniqueIndex('purchase_orders_company_number_uq').on(t.companyId, t.number),
    index('purchase_orders_company_date_idx').on(t.companyId, t.documentDate),
    index('purchase_orders_supplier_idx').on(t.supplierId),
    index('purchase_orders_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    // Owner-approved names: a posted PO is SENT (to the supplier).
    statusCheck('purchase_orders', t.status, [
      'DRAFT',
      'SENT',
      'PARTLY_RECEIVED',
      'RECEIVED',
      'CANCELLED',
    ]),
    check('purchase_orders_tax_mode_ck', sql`${t.taxMode} in ('INTRA', 'INTER')`),
  ],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    ...lineBase(() => purchaseOrders.id),
    ...pricedLineColumns(),
    receivedQty: numeric('received_qty', { precision: 15, scale: 3 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('purchase_order_lines_doc_line_uq').on(t.documentId, t.lineNo),
    index('purchase_order_lines_item_idx').on(t.companyId, t.itemId),
    check('purchase_order_lines_qty_ck', sql`${t.qty} > 0 and ${t.receivedQty} >= 0`),
    check('purchase_order_lines_received_ck', sql`${t.receivedQty} <= ${t.qty}`),
  ],
);

// ---------- goods receipt (GRN) ----------

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    ...documentColumns(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    supplierDocNo: text('supplier_doc_no'),
  },
  (t) => [
    uniqueIndex('goods_receipts_company_number_uq').on(t.companyId, t.number),
    index('goods_receipts_company_date_idx').on(t.companyId, t.documentDate),
    index('goods_receipts_supplier_idx').on(t.supplierId),
    index('goods_receipts_po_idx').on(t.purchaseOrderId),
    index('goods_receipts_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('goods_receipts', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
  ],
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    ...lineBase(() => goodsReceipts.id),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLines.id),
    returnedQty: numeric('returned_qty', { precision: 15, scale: 3 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('goods_receipt_lines_doc_line_uq').on(t.documentId, t.lineNo),
    index('goods_receipt_lines_po_line_idx').on(t.purchaseOrderLineId),
    check('goods_receipt_lines_qty_ck', sql`${t.qty} > 0 and ${t.returnedQty} >= 0`),
    check('goods_receipt_lines_returned_ck', sql`${t.returnedQty} <= ${t.qty}`),
  ],
);

// ---------- purchase bill ----------

export const purchaseBills = pgTable(
  'purchase_bills',
  {
    ...documentColumns(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    supplierBillNo: text('supplier_bill_no').notNull(),
    supplierBillDate: date('supplier_bill_date').notNull(),
    dueDate: date('due_date'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    ...taxTotals(),
    /**
     * Settled by posted payments (incl. TDS); raised on payment post, lowered on payment cancel
     * (accounts/payment). The check is the last line of defence against over-allocation.
     */
    paidAmount: numeric('paid_amount', { precision: 15, scale: 2 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('purchase_bills_company_number_uq').on(t.companyId, t.number),
    index('purchase_bills_company_date_idx').on(t.companyId, t.documentDate),
    index('purchase_bills_supplier_idx').on(t.supplierId),
    index('purchase_bills_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('purchase_bills', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
    check('purchase_bills_tax_mode_ck', sql`${t.taxMode} in ('INTRA', 'INTER')`),
    check(
      'purchase_bills_paid_amount_ck',
      sql`${t.paidAmount} >= 0 and ${t.paidAmount} <= ${t.grandTotal}`,
    ),
  ],
);

export const purchaseBillLines = pgTable(
  'purchase_bill_lines',
  {
    ...lineBase(() => purchaseBills.id),
    ...pricedLineColumns(),
    goodsReceiptLineId: uuid('goods_receipt_line_id').references(() => goodsReceiptLines.id),
  },
  (t) => [
    uniqueIndex('purchase_bill_lines_doc_line_uq').on(t.documentId, t.lineNo),
    check('purchase_bill_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

/** GRNs billed by a purchase bill (a bill may cover several GRNs of the same supplier). */
export const purchaseBillGoodsReceipts = pgTable(
  'purchase_bill_goods_receipts',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    purchaseBillId: uuid('purchase_bill_id')
      .notNull()
      .references(() => purchaseBills.id, { onDelete: 'cascade' }),
    goodsReceiptId: uuid('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipts.id),
  },
  (t) => [primaryKey({ columns: [t.purchaseBillId, t.goodsReceiptId] })],
);

// ---------- purchase return ----------

export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    ...documentColumns(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    goodsReceiptId: uuid('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipts.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    reason: text('reason'),
  },
  (t) => [
    uniqueIndex('purchase_returns_company_number_uq').on(t.companyId, t.number),
    index('purchase_returns_company_date_idx').on(t.companyId, t.documentDate),
    index('purchase_returns_grn_idx').on(t.goodsReceiptId),
    statusCheck('purchase_returns', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
  ],
);

export const purchaseReturnLines = pgTable(
  'purchase_return_lines',
  {
    ...lineBase(() => purchaseReturns.id),
    goodsReceiptLineId: uuid('goods_receipt_line_id')
      .notNull()
      .references(() => goodsReceiptLines.id),
  },
  (t) => [
    uniqueIndex('purchase_return_lines_doc_line_uq').on(t.documentId, t.lineNo),
    check('purchase_return_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

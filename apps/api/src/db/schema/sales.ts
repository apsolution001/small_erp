/**
 * Sales (owner-approved 2026-12-11, mirrors Purchase): Quotation → Sales Order → Delivery Challan
 * (stock OUT) → Sales Invoice (no stock) → Sales Return (stock IN). Quotation and Sales Order are
 * optional steps; an invoice always comes from one or more posted challans.
 *
 * Every document: DRAFT (editable, no number) → posted (number `PPP-MMYY-NNNN` from the document
 * date) → CANCELLED. Posted status per document: quotation SENT, sales order CONFIRMED (then
 * PARTLY_DELIVERED / DELIVERED, set by challans), challan / invoice / return POSTED.
 * GST split by state: customer BILLING state = company state → CGST + SGST, else IGST.
 * Money numeric(15,2), quantity numeric(15,3), rates/percent numeric(5,2). Column helpers:
 * `documents.ts`. Every table has `company_id` + Row-Level Security (migration 0015).
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies } from './companies.js';
import { leads } from './crm.js';
import {
  binColumn,
  documentColumns,
  lineBase,
  lineUnitCheck,
  pricedLineColumns,
  statusCheck,
  taxModeCheck,
  taxTotals,
} from './documents.js';
import { customers, paymentTerms, warehouses } from './masters.js';

const qtyColumn = (name: string) =>
  numeric(name, { precision: 15, scale: 3 }).notNull().default('0');

// ---------- quotation ----------

export const quotations = pgTable(
  'quotations',
  {
    ...documentColumns(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    validUntil: date('valid_until'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    /** Optional CRM lead (deal) of the same company; posting never changes its stage. */
    leadId: uuid('lead_id').references(() => leads.id),
    ...taxTotals(),
  },
  (t) => [
    uniqueIndex('quotations_company_number_uq').on(t.companyId, t.number),
    index('quotations_company_date_idx').on(t.companyId, t.documentDate),
    index('quotations_customer_idx').on(t.customerId),
    index('quotations_lead_idx').on(t.leadId),
    index('quotations_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('quotations', t.status, ['DRAFT', 'SENT', 'CANCELLED']),
    taxModeCheck('quotations', t.taxMode),
  ],
);

export const quotationLines = pgTable(
  'quotation_lines',
  {
    ...lineBase(() => quotations.id),
    ...pricedLineColumns(),
  },
  (t) => [
    uniqueIndex('quotation_lines_doc_line_uq').on(t.documentId, t.lineNo),
    lineUnitCheck('quotation_lines', t),
    index('quotation_lines_item_idx').on(t.companyId, t.itemId),
    check('quotation_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

// ---------- sales order ----------

export const salesOrders = pgTable(
  'sales_orders',
  {
    ...documentColumns(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    quotationId: uuid('quotation_id').references(() => quotations.id),
    customerPoNo: text('customer_po_no'),
    customerPoDate: date('customer_po_date'),
    expectedDeliveryDate: date('expected_delivery_date'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    ...taxTotals(),
  },
  (t) => [
    uniqueIndex('sales_orders_company_number_uq').on(t.companyId, t.number),
    index('sales_orders_company_date_idx').on(t.companyId, t.documentDate),
    index('sales_orders_customer_idx').on(t.customerId),
    index('sales_orders_quotation_idx').on(t.quotationId),
    index('sales_orders_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('sales_orders', t.status, [
      'DRAFT',
      'CONFIRMED',
      'PARTLY_DELIVERED',
      'DELIVERED',
      'CANCELLED',
    ]),
    taxModeCheck('sales_orders', t.taxMode),
  ],
);

export const salesOrderLines = pgTable(
  'sales_order_lines',
  {
    ...lineBase(() => salesOrders.id),
    ...pricedLineColumns(),
    quotationLineId: uuid('quotation_line_id').references(() => quotationLines.id),
    deliveredQty: qtyColumn('delivered_qty'),
  },
  (t) => [
    uniqueIndex('sales_order_lines_doc_line_uq').on(t.documentId, t.lineNo),
    lineUnitCheck('sales_order_lines', t),
    index('sales_order_lines_item_idx').on(t.companyId, t.itemId),
    index('sales_order_lines_quotation_line_idx').on(t.quotationLineId),
    check('sales_order_lines_qty_ck', sql`${t.qty} > 0 and ${t.deliveredQty} >= 0`),
    check('sales_order_lines_delivered_ck', sql`${t.deliveredQty} <= ${t.qty}`),
  ],
);

// ---------- delivery challan (stock OUT) ----------

export const deliveryChallans = pgTable(
  'delivery_challans',
  {
    ...documentColumns(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    vehicleNo: text('vehicle_no'),
    transporter: text('transporter'),
  },
  (t) => [
    uniqueIndex('delivery_challans_company_number_uq').on(t.companyId, t.number),
    index('delivery_challans_company_date_idx').on(t.companyId, t.documentDate),
    index('delivery_challans_customer_idx').on(t.customerId),
    index('delivery_challans_so_idx').on(t.salesOrderId),
    index('delivery_challans_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('delivery_challans', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
  ],
);

export const deliveryChallanLines = pgTable(
  'delivery_challan_lines',
  {
    ...lineBase(() => deliveryChallans.id),
    binId: binColumn(),
    salesOrderLineId: uuid('sales_order_line_id').references(() => salesOrderLines.id),
    /** Sum of posted sales returns against this line. */
    returnedQty: qtyColumn('returned_qty'),
  },
  (t) => [
    uniqueIndex('delivery_challan_lines_doc_line_uq').on(t.documentId, t.lineNo),
    lineUnitCheck('delivery_challan_lines', t),
    index('delivery_challan_lines_so_line_idx').on(t.salesOrderLineId),
    check('delivery_challan_lines_qty_ck', sql`${t.qty} > 0 and ${t.returnedQty} >= 0`),
    check('delivery_challan_lines_returned_ck', sql`${t.returnedQty} <= ${t.qty}`),
  ],
);

// ---------- sales invoice (no stock) ----------

export const salesInvoices = pgTable(
  'sales_invoices',
  {
    ...documentColumns(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    salesOrderId: uuid('sales_order_id').references(() => salesOrders.id),
    /** Empty on input → invoice date + payment term days (set by the API). */
    dueDate: date('due_date'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
    ...taxTotals(),
    /**
     * Settled by posted receipts (incl. TDS the customer deducted); raised on receipt post, lowered
     * on receipt cancel (accounts/receipt). The check is the last line of defence against
     * over-allocation.
     */
    paidAmount: numeric('paid_amount', { precision: 15, scale: 2 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('sales_invoices_company_number_uq').on(t.companyId, t.number),
    index('sales_invoices_company_date_idx').on(t.companyId, t.documentDate),
    index('sales_invoices_customer_idx').on(t.customerId),
    index('sales_invoices_so_idx').on(t.salesOrderId),
    index('sales_invoices_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('sales_invoices', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
    taxModeCheck('sales_invoices', t.taxMode),
    check(
      'sales_invoices_paid_amount_ck',
      sql`${t.paidAmount} >= 0 and ${t.paidAmount} <= ${t.grandTotal}`,
    ),
  ],
);

export const salesInvoiceLines = pgTable(
  'sales_invoice_lines',
  {
    ...lineBase(() => salesInvoices.id),
    ...pricedLineColumns(),
    /** Every invoice line bills a challan line (no invoice without a challan). */
    deliveryChallanLineId: uuid('delivery_challan_line_id')
      .notNull()
      .references(() => deliveryChallanLines.id),
  },
  (t) => [
    uniqueIndex('sales_invoice_lines_doc_line_uq').on(t.documentId, t.lineNo),
    lineUnitCheck('sales_invoice_lines', t),
    index('sales_invoice_lines_dc_line_idx').on(t.deliveryChallanLineId),
    check('sales_invoice_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

/** Challans billed by a sales invoice (an invoice may cover several challans of one customer). */
export const salesInvoiceDeliveryChallans = pgTable(
  'sales_invoice_delivery_challans',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    salesInvoiceId: uuid('sales_invoice_id')
      .notNull()
      .references(() => salesInvoices.id, { onDelete: 'cascade' }),
    deliveryChallanId: uuid('delivery_challan_id')
      .notNull()
      .references(() => deliveryChallans.id),
  },
  (t) => [
    primaryKey({ columns: [t.salesInvoiceId, t.deliveryChallanId] }),
    index('sales_invoice_delivery_challans_dc_idx').on(t.deliveryChallanId),
  ],
);

// ---------- sales return (stock IN) ----------

export const salesReturns = pgTable(
  'sales_returns',
  {
    ...documentColumns(),
    /** Customer and warehouse are copied from the challan by the API. */
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    deliveryChallanId: uuid('delivery_challan_id')
      .notNull()
      .references(() => deliveryChallans.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    reason: text('reason'),
  },
  (t) => [
    uniqueIndex('sales_returns_company_number_uq').on(t.companyId, t.number),
    index('sales_returns_company_date_idx').on(t.companyId, t.documentDate),
    index('sales_returns_customer_idx').on(t.customerId),
    index('sales_returns_dc_idx').on(t.deliveryChallanId),
    index('sales_returns_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    statusCheck('sales_returns', t.status, ['DRAFT', 'POSTED', 'CANCELLED']),
  ],
);

export const salesReturnLines = pgTable(
  'sales_return_lines',
  {
    ...lineBase(() => salesReturns.id),
    binId: binColumn(),
    deliveryChallanLineId: uuid('delivery_challan_line_id')
      .notNull()
      .references(() => deliveryChallanLines.id),
  },
  (t) => [
    uniqueIndex('sales_return_lines_doc_line_uq').on(t.documentId, t.lineNo),
    lineUnitCheck('sales_return_lines', t),
    index('sales_return_lines_dc_line_idx').on(t.deliveryChallanLineId),
    check('sales_return_lines_qty_ck', sql`${t.qty} > 0`),
  ],
);

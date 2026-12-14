/**
 * Accounts (owner-approved 2026-12-11): party ledger only. There is NO ledger table: the party
 * ledger and outstanding are queries over posted documents. Part 1 is the payable side: the
 * Payment (PAY) document and its allocations to purchase bills / the supplier's opening balance.
 * Part 2, the receivable side, mirrors them: the Receipt (RCP) document and its allocations to
 * sales invoices / the customer's opening balance.
 *
 * Money numeric(15,2). Life cycle DRAFT → POSTED (number) → CANCELLED, like every document.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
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
import { documentColumns } from './documents.js';
import { customers, suppliers } from './masters.js';
import { purchaseBills } from './purchase.js';
import { salesInvoices } from './sales.js';

export const payments = pgTable(
  'payments',
  {
    ...documentColumns(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** CASH / BANK / UPI / CHEQUE (fixed backend list). */
    mode: text('mode').notNull(),
    referenceNo: text('reference_no'),
    referenceDate: date('reference_date'),
    /** Net amount paid. */
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
    tdsAmount: numeric('tds_amount', { precision: 15, scale: 2 }).notNull().default('0'),
    /** Sum of the allocations. */
    allocatedTotal: numeric('allocated_total', { precision: 15, scale: 2 }).notNull().default('0'),
    /** amount + tds − allocated: the advance kept on account. */
    onAccountAmount: numeric('on_account_amount', { precision: 15, scale: 2 })
      .notNull()
      .default('0'),
  },
  (t) => [
    uniqueIndex('payments_company_number_uq').on(t.companyId, t.number),
    index('payments_company_date_idx').on(t.companyId, t.documentDate),
    index('payments_supplier_idx').on(t.companyId, t.supplierId),
    index('payments_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    index('payments_reference_trgm_idx').using('gin', t.referenceNo.op('gin_trgm_ops')),
    check('payments_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
    check('payments_mode_ck', sql`${t.mode} in ('CASH', 'BANK', 'UPI', 'CHEQUE')`),
    check(
      'payments_amounts_ck',
      sql`${t.amount} > 0 and ${t.tdsAmount} >= 0 and ${t.allocatedTotal} >= 0 and ${t.onAccountAmount} >= 0 and ${t.onAccountAmount} = ${t.amount} + ${t.tdsAmount} - ${t.allocatedTotal}`,
    ),
  ],
);

/**
 * What a payment settles: a purchase bill (`BILL`) or the supplier's opening balance (`OPENING`,
 * no bill; at most one per payment). Replaced as a whole while the payment is a draft.
 */
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    targetType: text('target_type').notNull(),
    purchaseBillId: uuid('purchase_bill_id').references(() => purchaseBills.id),
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  },
  (t) => [
    index('payment_allocations_company_idx').on(t.companyId),
    index('payment_allocations_bill_idx').on(t.companyId, t.purchaseBillId),
    uniqueIndex('payment_allocations_payment_bill_uq').on(t.paymentId, t.purchaseBillId),
    uniqueIndex('payment_allocations_payment_opening_uq')
      .on(t.paymentId)
      .where(sql`${t.targetType} = 'OPENING'`),
    check('payment_allocations_target_ck', sql`${t.targetType} in ('BILL', 'OPENING')`),
    check(
      'payment_allocations_bill_ck',
      sql`(${t.targetType} = 'BILL') = (${t.purchaseBillId} is not null)`,
    ),
    check('payment_allocations_amount_ck', sql`${t.amount} > 0`),
  ],
);

export const receipts = pgTable(
  'receipts',
  {
    ...documentColumns(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    /** CASH / BANK / UPI / CHEQUE (fixed backend list, same as payments). */
    mode: text('mode').notNull(),
    referenceNo: text('reference_no'),
    referenceDate: date('reference_date'),
    /** Net amount received. */
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
    /** TDS the customer deducted. */
    tdsAmount: numeric('tds_amount', { precision: 15, scale: 2 }).notNull().default('0'),
    /** Sum of the allocations. */
    allocatedTotal: numeric('allocated_total', { precision: 15, scale: 2 }).notNull().default('0'),
    /** amount + tds − allocated: the advance kept on account. */
    onAccountAmount: numeric('on_account_amount', { precision: 15, scale: 2 })
      .notNull()
      .default('0'),
  },
  (t) => [
    uniqueIndex('receipts_company_number_uq').on(t.companyId, t.number),
    index('receipts_company_date_idx').on(t.companyId, t.documentDate),
    index('receipts_customer_idx').on(t.companyId, t.customerId),
    index('receipts_number_trgm_idx').using('gin', t.number.op('gin_trgm_ops')),
    index('receipts_reference_trgm_idx').using('gin', t.referenceNo.op('gin_trgm_ops')),
    check('receipts_status_ck', sql`${t.status} in ('DRAFT', 'POSTED', 'CANCELLED')`),
    check('receipts_mode_ck', sql`${t.mode} in ('CASH', 'BANK', 'UPI', 'CHEQUE')`),
    check(
      'receipts_amounts_ck',
      sql`${t.amount} > 0 and ${t.tdsAmount} >= 0 and ${t.allocatedTotal} >= 0 and ${t.onAccountAmount} >= 0 and ${t.onAccountAmount} = ${t.amount} + ${t.tdsAmount} - ${t.allocatedTotal}`,
    ),
  ],
);

/**
 * What a receipt settles: a sales invoice (`INVOICE`) or the customer's opening balance
 * (`OPENING`, no invoice; at most one per receipt). Replaced as a whole while the receipt is a
 * draft.
 */
export const receiptAllocations = pgTable(
  'receipt_allocations',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => receipts.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    targetType: text('target_type').notNull(),
    salesInvoiceId: uuid('sales_invoice_id').references(() => salesInvoices.id),
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  },
  (t) => [
    index('receipt_allocations_company_idx').on(t.companyId),
    index('receipt_allocations_invoice_idx').on(t.companyId, t.salesInvoiceId),
    uniqueIndex('receipt_allocations_receipt_invoice_uq').on(t.receiptId, t.salesInvoiceId),
    uniqueIndex('receipt_allocations_receipt_opening_uq')
      .on(t.receiptId)
      .where(sql`${t.targetType} = 'OPENING'`),
    check('receipt_allocations_target_ck', sql`${t.targetType} in ('INVOICE', 'OPENING')`),
    check(
      'receipt_allocations_invoice_ck',
      sql`(${t.targetType} = 'INVOICE') = (${t.salesInvoiceId} is not null)`,
    ),
    check('receipt_allocations_amount_ck', sql`${t.amount} > 0`),
  ],
);

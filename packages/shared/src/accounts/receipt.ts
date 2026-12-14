/**
 * Receipt (RCP) contract — Accounts part 2, the receivable side. Mirrors the Payment (PAY)
 * contract (`payment.ts`) with customers and sales invoices.
 *
 * A receipt is money received from ONE customer: the net amount received (`amount`, > 0) plus the
 * TDS the customer deducted (`tdsAmount`, default 0) settle invoices. Allocations spread
 * `amount + tdsAmount` over the customer's POSTED invoices dated on or before the receipt (and/or
 * its opening balance); whatever is not allocated stays ON ACCOUNT (an advance), so
 * `onAccountAmount = amount + tds − allocated ≥ 0`. An allocation may never exceed what is left on
 * that invoice (re-checked under row locks on post).
 *
 * Life cycle (`core/documents.ts`): DRAFT (editable, deletable) → POSTED (number RCP-MMYY-NNNN from
 * the receipt date; invoices' paid amounts go up) → CANCELLED (paid amounts go back down). A posted
 * receipt is never edited: cancel it and enter a new one.
 *
 * Allocation targets: `INVOICE` (a sales invoice) or `OPENING` (the customer's opening balance from
 * the master, at most one OPENING line per receipt).
 *
 * Routes (under `/api/accounts/receipts`): list, `GET /:id`, `POST` (DRAFT), `PATCH /:id`,
 * `DELETE /:id`, `POST /:id/post`, `POST /:id/cancel`, `GET /export`, and
 * `GET /open-items?customerId&asOf` (what the form can allocate to).
 */
import { z } from 'zod';
import {
  codeNameRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentStatusSchema,
  MAX_DOCUMENT_LINES,
  optionalDateSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { optionalText } from '../masters/common.js';
import { optionalMoneySchema, positiveMoneySchema } from './payment.js';

/** How the customer paid: the same fixed list as payments (`PAYMENT_MODES`). */
export const receiptModeSchema = z.enum(['CASH', 'BANK', 'UPI', 'CHEQUE'], {
  error: 'Choose how it was received.',
});

/** What a receipt allocation settles. */
export const RECEIPT_ALLOCATION_TARGETS = {
  INVOICE: 'Invoice',
  OPENING: 'Opening balance',
} as const;
export type ReceiptAllocationTarget = keyof typeof RECEIPT_ALLOCATION_TARGETS;
export const receiptAllocationTargetSchema = z.enum(['INVOICE', 'OPENING']);

export const receiptAllocationInputSchema = z
  .object({
    targetType: receiptAllocationTargetSchema.prefault('INVOICE'),
    /** The invoice settled; `null` for the opening balance. */
    salesInvoiceId: z.uuid('Choose an invoice.').nullable().prefault(null),
    amount: positiveMoneySchema,
  })
  .superRefine((value, ctx) => {
    if (value.targetType === 'INVOICE' && value.salesInvoiceId === null) {
      ctx.addIssue({ code: 'custom', path: ['salesInvoiceId'], message: 'Choose an invoice.' });
    }
    if (value.targetType === 'OPENING' && value.salesInvoiceId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['salesInvoiceId'],
        message: 'An opening balance line settles no invoice.',
      });
    }
  });
export type ReceiptAllocationInput = z.input<typeof receiptAllocationInputSchema>;

export const receiptInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  documentDate: requiredDateSchema,
  mode: receiptModeSchema,
  /** Cheque / UTR / UPI reference. */
  referenceNo: optionalText(60),
  referenceDate: optionalDateSchema,
  /** Net amount received from the customer. */
  amount: positiveMoneySchema,
  /** TDS the customer deducted (typed by the user; the customer's TDS certificate amount). */
  tdsAmount: optionalMoneySchema,
  notes: documentNotesSchema,
  /** May be empty: the whole receipt then stays on account (an advance). */
  allocations: z
    .array(receiptAllocationInputSchema)
    .max(MAX_DOCUMENT_LINES, `Use at most ${String(MAX_DOCUMENT_LINES)} lines.`)
    .prefault([]),
});
export type ReceiptInput = z.input<typeof receiptInputSchema>;

// ---------- answers ----------

export const receiptAllocationSchema = z.object({
  id: z.uuid(),
  targetType: receiptAllocationTargetSchema,
  /** The invoice settled; `null` for the opening balance. */
  invoice: z
    .object({
      id: z.uuid(),
      number: z.string(),
      documentDate: z.iso.date(),
      dueDate: z.iso.date().nullable(),
      grandTotal: z.string(),
    })
    .nullable(),
  amount: z.string(),
});
export type ReceiptAllocation = z.infer<typeof receiptAllocationSchema>;

export const receiptSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  customer: codeNameRefSchema,
  mode: receiptModeSchema,
  referenceNo: z.string().nullable(),
  referenceDate: z.iso.date().nullable(),
  amount: z.string(),
  tdsAmount: z.string(),
  allocatedTotal: z.string(),
  onAccountAmount: z.string(),
  allocations: z.array(receiptAllocationSchema),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const receiptRowSchema = receiptSchema.omit({ allocations: true });
export const receiptListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'amount',
]).extend({
  status: documentStatusSchema.optional(),
  customerId: z.uuid().optional(),
  mode: receiptModeSchema.optional(),
});
export const receiptListResponseSchema = listResponseSchema(receiptRowSchema);

// ---------- open items (what a receipt can settle) ----------

/** `GET /api/accounts/receipts/open-items`: the customer's unpaid invoices and opening balance. */
export const receivableOpenItemsQuerySchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  /** The receipt date: only invoices dated on or before it (and an opening balance dated so). */
  asOf: z.iso.date().optional(),
});

export const receivableOpenItemSchema = z.object({
  targetType: receiptAllocationTargetSchema,
  /** Null for the opening balance. */
  salesInvoiceId: z.uuid().nullable(),
  number: z.string().nullable(),
  documentDate: z.iso.date(),
  /** Due date (the invoice's, else its date; the opening balance's date). */
  dueDate: z.iso.date(),
  total: z.string(),
  paid: z.string(),
  balance: z.string(),
});
export type ReceivableOpenItem = z.infer<typeof receivableOpenItemSchema>;

export const receivableOpenItemsSchema = z.object({
  customer: codeNameRefSchema,
  /** Oldest due first. */
  items: z.array(receivableOpenItemSchema),
  /** Advances already on account from this customer (posted receipts). */
  onAccount: z.string(),
});
export type ReceivableOpenItems = z.infer<typeof receivableOpenItemsSchema>;

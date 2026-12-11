/**
 * Payment (PAY) contract — Accounts part 1, the payable side (owner-approved 2026-12-11).
 *
 * A payment pays ONE supplier: the net amount paid (`amount`, > 0) plus the TDS deducted
 * (`tdsAmount`, default 0) settle bills. Allocations spread `amount + tdsAmount` over the
 * supplier's POSTED bills dated on or before the payment (and/or its opening balance); whatever is
 * not allocated stays ON ACCOUNT (an advance), so `onAccountAmount = amount + tds − allocated ≥ 0`.
 * An allocation may never exceed what is left on that bill (re-checked under row locks on post).
 *
 * Life cycle (`core/documents.ts`): DRAFT (editable, deletable) → POSTED (number PAY-MMYY-NNNN from
 * the payment date; bills' paid amounts go up) → CANCELLED (paid amounts go back down). A posted
 * payment is never edited: cancel it and enter a new one.
 *
 * Allocation targets: `BILL` (a purchase bill) or `OPENING` (the supplier's opening balance from
 * the master, at most one OPENING line per payment). The customer side (receipts, RCP) mirrors
 * this with invoices when Sales is built.
 *
 * Routes (under `/api/accounts/payments`): list, `GET /:id`, `POST` (DRAFT), `PATCH /:id`,
 * `DELETE /:id`, `POST /:id/post`, `POST /:id/cancel`, `GET /export`, and
 * `GET /open-items?supplierId&asOf` (what the form can allocate to).
 */
import { z } from 'zod';
import {
  codeNameRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  MAX_DOCUMENT_LINES,
  optionalDateSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { toPaise } from '../core/money.js';
import { moneySchema, optionalText } from '../masters/common.js';
import { documentStatusSchema } from '../purchase/purchase.js';

/** How the supplier was paid: a fixed backend list (no bank master). */
export const PAYMENT_MODES = {
  CASH: 'Cash',
  BANK: 'Bank transfer',
  UPI: 'UPI',
  CHEQUE: 'Cheque',
} as const;
export type PaymentMode = keyof typeof PAYMENT_MODES;
export const paymentModeSchema = z.enum(['CASH', 'BANK', 'UPI', 'CHEQUE'], {
  error: 'Choose how it was paid.',
});

/** What an allocation settles. */
export const ALLOCATION_TARGETS = { BILL: 'Bill', OPENING: 'Opening balance' } as const;
export type AllocationTarget = keyof typeof ALLOCATION_TARGETS;
export const allocationTargetSchema = z.enum(['BILL', 'OPENING']);

/** Money above 0 (`"0"` and `"0.00"` are refused). */
export const positiveMoneySchema = moneySchema.refine(
  (value) => toPaise(value) > 0n,
  'Enter an amount above 0.',
);

/** Money that may be left empty: empty → `"0"`. */
export const optionalMoneySchema = z
  .string()
  .trim()
  .transform((value) => (value === '' ? '0' : value))
  .pipe(moneySchema)
  .prefault('');

export const paymentAllocationInputSchema = z
  .object({
    targetType: allocationTargetSchema.prefault('BILL'),
    /** The bill settled; `null` for the opening balance. */
    purchaseBillId: z.uuid('Choose a bill.').nullable().prefault(null),
    amount: positiveMoneySchema,
  })
  .superRefine((value, ctx) => {
    if (value.targetType === 'BILL' && value.purchaseBillId === null) {
      ctx.addIssue({ code: 'custom', path: ['purchaseBillId'], message: 'Choose a bill.' });
    }
    if (value.targetType === 'OPENING' && value.purchaseBillId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['purchaseBillId'],
        message: 'An opening balance line settles no bill.',
      });
    }
  });
export type PaymentAllocationInput = z.input<typeof paymentAllocationInputSchema>;

export const paymentInputSchema = z.object({
  supplierId: z.uuid('Choose a supplier.'),
  documentDate: requiredDateSchema,
  mode: paymentModeSchema,
  /** Cheque / UTR / UPI reference. */
  referenceNo: optionalText(60),
  referenceDate: optionalDateSchema,
  /** Net amount paid to the supplier. */
  amount: positiveMoneySchema,
  /** TDS deducted (prefilled on the form from the supplier's TDS %; editable). */
  tdsAmount: optionalMoneySchema,
  notes: documentNotesSchema,
  /** May be empty: the whole payment then stays on account (an advance). */
  allocations: z
    .array(paymentAllocationInputSchema)
    .max(MAX_DOCUMENT_LINES, `Use at most ${String(MAX_DOCUMENT_LINES)} lines.`)
    .prefault([]),
});
export type PaymentInput = z.input<typeof paymentInputSchema>;

// ---------- answers ----------

export const paymentAllocationSchema = z.object({
  id: z.uuid(),
  targetType: allocationTargetSchema,
  /** The bill settled; `null` for the opening balance. */
  bill: z
    .object({
      id: z.uuid(),
      number: z.string(),
      documentDate: z.iso.date(),
      dueDate: z.iso.date().nullable(),
      supplierBillNo: z.string(),
      grandTotal: z.string(),
    })
    .nullable(),
  amount: z.string(),
});
export type PaymentAllocation = z.infer<typeof paymentAllocationSchema>;

export const paymentSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  supplier: codeNameRefSchema,
  mode: paymentModeSchema,
  referenceNo: z.string().nullable(),
  referenceDate: z.iso.date().nullable(),
  amount: z.string(),
  tdsAmount: z.string(),
  allocatedTotal: z.string(),
  onAccountAmount: z.string(),
  allocations: z.array(paymentAllocationSchema),
});
export type Payment = z.infer<typeof paymentSchema>;

export const paymentRowSchema = paymentSchema.omit({ allocations: true });
export const paymentListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'amount',
]).extend({
  status: documentStatusSchema.optional(),
  supplierId: z.uuid().optional(),
  mode: paymentModeSchema.optional(),
});
export const paymentListResponseSchema = listResponseSchema(paymentRowSchema);

// ---------- open items (what a payment can settle) ----------

/** `GET /api/accounts/payments/open-items`: the supplier's unpaid bills and opening balance. */
export const payableOpenItemsQuerySchema = z.object({
  supplierId: z.uuid('Choose a supplier.'),
  /** The payment date: only bills dated on or before it (and an opening balance dated so). */
  asOf: z.iso.date().optional(),
});

export const payableOpenItemSchema = z.object({
  targetType: allocationTargetSchema,
  /** Null for the opening balance. */
  purchaseBillId: z.uuid().nullable(),
  number: z.string().nullable(),
  supplierBillNo: z.string().nullable(),
  documentDate: z.iso.date(),
  /** Due date (the bill's, else its date; the opening balance's date). */
  dueDate: z.iso.date(),
  total: z.string(),
  /** Taxable value (TDS base); `"0.00"` for the opening balance (no tax split known). */
  taxable: z.string(),
  paid: z.string(),
  balance: z.string(),
});
export type PayableOpenItem = z.infer<typeof payableOpenItemSchema>;

export const payableOpenItemsSchema = z.object({
  supplier: codeNameRefSchema.extend({ tdsPct: z.string() }),
  /** Oldest due first. */
  items: z.array(payableOpenItemSchema),
  /** Advances already on account with this supplier (posted payments). */
  onAccount: z.string(),
});
export type PayableOpenItems = z.infer<typeof payableOpenItemsSchema>;

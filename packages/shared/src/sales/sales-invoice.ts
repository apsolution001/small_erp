/**
 * Sales invoice contract (owner-approved 2026-12-11). Never moves stock (stock left on the challan).
 *
 * - Always made from one or more POSTED delivery challans of the same customer (1 to 50); no
 *   invoice without a challan. Optional sales order reference.
 * - Priced lines, each billing a challan line: qty ≤ delivered − already invoiced on posted
 *   invoices (returned qty does NOT reduce what can be billed, same as Purchase).
 * - Due date: empty → invoice date + the payment term's days (set by the API).
 * - Life cycle: DRAFT → POSTED (number `INV-MMYY-NNNN`) → CANCELLED. A posted invoice can't be
 *   cancelled while a receipt that is not cancelled (draft or posted) settles it.
 * - Paid amount: raised by posted receipts (accounts/receipt), lowered when they are cancelled.
 *
 * Routes under `/api/sales/invoices`: the document routes (see quotation.ts), plus the invoice
 * form's two reads: `challan-options` and `billable/:deliveryChallanId` (schemas below).
 */
import { z } from 'zod';
import {
  documentItemRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentStatusSchema,
  documentTotalsSchema,
  linesSchema,
  nameRefSchema,
  optionalDateSchema,
  pricedLineAmountsSchema,
  pricedLineInputSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema, optionsQuerySchema } from '../core/list.js';
import { billPaymentStatusSchema } from '../purchase/purchase.js';
import { salesCustomerRefSchema, postedDocumentRefSchema } from './sales-common.js';

/** Most challans one invoice may cover. */
export const MAX_INVOICE_CHALLANS = 50;

export const salesInvoiceLineInputSchema = pricedLineInputSchema.extend({
  deliveryChallanLineId: z.uuid('Choose the challan line.'),
});

export const salesInvoiceInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  /** Challans this invoice covers (same customer, posted). */
  deliveryChallanIds: z
    .array(z.uuid())
    .min(1, 'Choose at least one delivery challan.')
    .max(MAX_INVOICE_CHALLANS, `Choose at most ${String(MAX_INVOICE_CHALLANS)} challans.`),
  salesOrderId: z.uuid().nullable().prefault(null),
  documentDate: requiredDateSchema,
  /** Empty → the API sets it from the payment term (invoice date + days). */
  dueDate: optionalDateSchema,
  paymentTermId: z.uuid().nullable().prefault(null),
  notes: documentNotesSchema,
  lines: linesSchema(salesInvoiceLineInputSchema),
});
export type SalesInvoiceInput = z.input<typeof salesInvoiceInputSchema>;

export const salesInvoiceLineSchema = pricedLineAmountsSchema.extend({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  qty: z.string(),
  deliveryChallanLineId: z.uuid(),
});

export const salesInvoiceSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  customer: salesCustomerRefSchema,
  salesOrder: postedDocumentRefSchema.nullable(),
  deliveryChallans: z.array(postedDocumentRefSchema),
  dueDate: z.iso.date().nullable(),
  paymentTerm: nameRefSchema.nullable(),
  ...documentTotalsSchema.shape,
  /** Received through posted receipts (incl. TDS the customer deducted). */
  paidAmount: z.string(),
  /** grandTotal − paidAmount. */
  balance: z.string(),
  /** Unpaid / Partly paid / Paid (`billPaymentStatus`, the same rule as purchase bills). */
  paymentStatus: billPaymentStatusSchema,
  lines: z.array(salesInvoiceLineSchema),
});
export type SalesInvoice = z.infer<typeof salesInvoiceSchema>;

export const salesInvoiceRowSchema = salesInvoiceSchema.omit({ lines: true });
export const salesInvoiceListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'dueDate',
  'grandTotal',
]).extend({
  status: documentStatusSchema.optional(),
  customerId: z.uuid().optional(),
});
export const salesInvoiceListResponseSchema = listResponseSchema(salesInvoiceRowSchema);

/**
 * `GET /api/sales/invoices/challan-options?customerId&q`: the customer's posted challans with
 * something left to invoice (dropdown; answers `optionsResponseSchema`).
 */
export const salesInvoiceChallanOptionsQuerySchema = optionsQuerySchema.extend({
  customerId: z.uuid('Choose a customer.'),
});
export type SalesInvoiceChallanOptionsQuery = z.input<typeof salesInvoiceChallanOptionsQuerySchema>;

export const salesInvoiceBillableLineSchema = z.object({
  deliveryChallanLineId: z.uuid(),
  item: documentItemRefSchema,
  /** Delivered on the challan line. */
  deliveredQty: z.string(),
  /** On POSTED invoices (drafts and cancelled invoices do not count; returns never do). */
  invoicedQty: z.string(),
  /** delivered − invoiced, never below 0. */
  billableQty: z.string(),
  /** Suggested price: the sales order line's when the challan line has one, else the item's sale price. */
  rate: z.string(),
  discountPct: z.string(),
  gstRate: z.number(),
});
export type SalesInvoiceBillableLine = z.infer<typeof salesInvoiceBillableLineSchema>;

/** `GET /api/sales/invoices/billable/:deliveryChallanId`: one posted challan's lines to invoice. */
export const salesInvoiceBillableSchema = z.object({
  deliveryChallan: z.object({
    id: z.uuid(),
    number: z.string(),
    documentDate: z.iso.date(),
    customer: salesCustomerRefSchema,
    salesOrder: postedDocumentRefSchema.nullable(),
  }),
  lines: z.array(salesInvoiceBillableLineSchema),
});
export type SalesInvoiceBillable = z.infer<typeof salesInvoiceBillableSchema>;

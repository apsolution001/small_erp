/**
 * Purchase contracts (owner-approved 2026-12-09): Purchase Order → Goods Receipt (stock IN) →
 * Purchase Bill (no stock; adds to supplier outstanding later) → Purchase Return (stock OUT).
 * Life cycle and shared pieces: `core/documents.ts`. GST: `core/gst.ts` (by supplier state).
 *
 * Routes (each under `/api/purchase/<orders|receipts|bills|returns>`): list, `GET /:id`, `POST`
 * (creates a DRAFT), `PATCH /:id` (DRAFT only, full input), `DELETE /:id` (DRAFT only),
 * `POST /:id/post`, `POST /:id/cancel`, `GET /export`; orders also `GET /:id/pending`
 * (lines still to receive, for a new GRN) and receipts `GET /:id/returnable` (for a return).
 * When the company does not require posting a document (`settings/purchase-posting.ts`), `POST` and
 * `PATCH` answer it already posted; a posted order then stays `editable` until a GRN or bill refers
 * to it.
 *
 * Lines may be entered in the item's main or second unit (`lineQuantitiesSchema`): `qty` and every
 * received / pending / returned quantity stay in the main unit; `rate` is per the unit entered.
 */
import { z } from 'zod';
import {
  binIdInputSchema,
  binRefSchema,
  codeNameRefSchema,
  documentItemRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentStatusSchema,
  documentTotalsSchema,
  enteredQtyInputSchema,
  enteredQtyLineInputSchema,
  lineQuantitiesSchema,
  linesSchema,
  lineUnitSchema,
  nameRefSchema,
  optionalDateSchema,
  pricedLineAmountsSchema,
  pricedLineInputSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { toPaise } from '../core/money.js';
import { optionalText } from '../masters/common.js';

const supplierRefSchema = codeNameRefSchema.extend({ stateCode: z.string() });

// ---------- purchase order ----------

export const PURCHASE_ORDER_STATUSES = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTLY_RECEIVED: 'Partly received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
} as const;
export const purchaseOrderStatusSchema = z.enum([
  'DRAFT',
  'SENT',
  'PARTLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
]);

export const purchaseOrderInputSchema = z.object({
  supplierId: z.uuid('Choose a supplier.'),
  documentDate: requiredDateSchema,
  expectedDate: optionalDateSchema,
  /** Prefilled from the supplier; changeable. */
  paymentTermId: z.uuid().nullable().prefault(null),
  notes: documentNotesSchema,
  lines: linesSchema(pricedLineInputSchema),
});
export type PurchaseOrderInput = z.input<typeof purchaseOrderInputSchema>;

export const purchaseOrderLineSchema = pricedLineAmountsSchema.extend({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  ...lineQuantitiesSchema.shape,
  receivedQty: z.string(),
  pendingQty: z.string(),
});

export const purchaseOrderSchema = documentMetaSchema.extend({
  status: purchaseOrderStatusSchema,
  supplier: supplierRefSchema,
  expectedDate: z.iso.date().nullable(),
  paymentTerm: nameRefSchema.nullable(),
  ...documentTotalsSchema.shape,
  /** Whether `PATCH` is allowed now (detail answers only). */
  editable: z.boolean(),
  lines: z.array(purchaseOrderLineSchema),
});
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;

/** List rows carry the header and totals only (no lines). */
export const purchaseOrderRowSchema = purchaseOrderSchema.omit({ lines: true, editable: true });
export const purchaseOrderListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'grandTotal',
]).extend({
  status: purchaseOrderStatusSchema.optional(),
  supplierId: z.uuid().optional(),
});
export const purchaseOrderListResponseSchema = listResponseSchema(purchaseOrderRowSchema);

// ---------- goods receipt (GRN) ----------

export const goodsReceiptLineInputSchema = enteredQtyLineInputSchema.extend({
  /** Set when receiving against a PO line; received qty can't exceed the line's pending qty. */
  purchaseOrderLineId: z.uuid().nullable().prefault(null),
  binId: binIdInputSchema,
});

export const goodsReceiptInputSchema = z.object({
  supplierId: z.uuid('Choose a supplier.'),
  purchaseOrderId: z.uuid().nullable().prefault(null),
  documentDate: requiredDateSchema,
  warehouseId: z.uuid('Choose a warehouse.'),
  supplierDocNo: optionalText(60),
  notes: documentNotesSchema,
  lines: linesSchema(goodsReceiptLineInputSchema),
});
export type GoodsReceiptInput = z.input<typeof goodsReceiptInputSchema>;

export const goodsReceiptLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  bin: binRefSchema,
  ...lineQuantitiesSchema.shape,
  /** On POSTED purchase returns; it also lowers what a bill may still take from this line. */
  returnedQty: z.string(),
  purchaseOrderLineId: z.uuid().nullable(),
});

export const goodsReceiptSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  supplier: supplierRefSchema,
  purchaseOrder: z.object({ id: z.uuid(), number: z.string() }).nullable(),
  warehouse: codeNameRefSchema,
  supplierDocNo: z.string().nullable(),
  lines: z.array(goodsReceiptLineSchema),
});
export type GoodsReceipt = z.infer<typeof goodsReceiptSchema>;

export const goodsReceiptRowSchema = goodsReceiptSchema.omit({ lines: true });
export const goodsReceiptListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  supplierId: z.uuid().optional(),
  purchaseOrderId: z.uuid().optional(),
  /** Only posted receipts with a line left to return whose item is in stock in their warehouse. */
  returnable: z.literal('true').optional(),
});
export const goodsReceiptListResponseSchema = listResponseSchema(goodsReceiptRowSchema);

/** `GET /api/purchase/orders/:id/pending`: PO lines with qty still to receive (new GRN). */
export const purchaseOrderPendingSchema = z.object({
  purchaseOrder: purchaseOrderRowSchema,
  lines: z.array(
    z.object({
      purchaseOrderLineId: z.uuid(),
      item: documentItemRefSchema,
      /** In the main unit. */
      pendingQty: z.string(),
      ...lineUnitSchema.shape,
      /** Per `enteredUom`; prefill with `prefillUnit` + `convertRate` (core/line-units.ts). */
      rate: z.string(),
      discountPct: z.string(),
      gstRate: z.number(),
    }),
  ),
});

// ---------- purchase bill ----------

/**
 * How much of a bill is paid (Accounts, 2026-12-11): derived from `paidAmount`, which posted
 * payments raise and cancelled payments lower. Balance = grand total − paid.
 */
export const BILL_PAYMENT_STATUSES = {
  UNPAID: 'Unpaid',
  PARTLY_PAID: 'Partly paid',
  PAID: 'Paid',
} as const;
export const billPaymentStatusSchema = z.enum(['UNPAID', 'PARTLY_PAID', 'PAID']);
export type BillPaymentStatus = z.infer<typeof billPaymentStatusSchema>;

/** Unpaid (nothing paid), Paid (nothing left), else Partly paid. */
export function billPaymentStatus(grandTotal: string, paidAmount: string): BillPaymentStatus {
  const paid = toPaise(paidAmount);
  if (paid <= 0n) return 'UNPAID';
  return paid >= toPaise(grandTotal) ? 'PAID' : 'PARTLY_PAID';
}

export const purchaseBillLineInputSchema = pricedLineInputSchema.extend({
  /** Set when billing a GRN line: at most received − returned − billed on other posted bills. */
  goodsReceiptLineId: z.uuid().nullable().prefault(null),
});

export const purchaseBillInputSchema = z.object({
  supplierId: z.uuid('Choose a supplier.'),
  purchaseOrderId: z.uuid().nullable().prefault(null),
  /** GRNs this bill covers (same supplier, posted). */
  goodsReceiptIds: z.array(z.uuid()).max(50).prefault([]),
  supplierBillNo: z.string().trim().min(1, 'Enter the supplier’s bill number.').max(60),
  supplierBillDate: requiredDateSchema,
  documentDate: requiredDateSchema,
  /** Empty → the API sets it from the payment term (bill date + days). */
  dueDate: optionalDateSchema,
  paymentTermId: z.uuid().nullable().prefault(null),
  notes: documentNotesSchema,
  lines: linesSchema(purchaseBillLineInputSchema),
});
export type PurchaseBillInput = z.input<typeof purchaseBillInputSchema>;

export const purchaseBillLineSchema = pricedLineAmountsSchema.extend({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  ...lineQuantitiesSchema.shape,
  goodsReceiptLineId: z.uuid().nullable(),
});

export const purchaseBillSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  supplier: supplierRefSchema,
  purchaseOrder: z.object({ id: z.uuid(), number: z.string() }).nullable(),
  goodsReceipts: z.array(z.object({ id: z.uuid(), number: z.string() })),
  supplierBillNo: z.string(),
  supplierBillDate: z.iso.date(),
  dueDate: z.iso.date().nullable(),
  paymentTerm: nameRefSchema.nullable(),
  ...documentTotalsSchema.shape,
  /** Paid by posted payments (incl. TDS deducted). */
  paidAmount: z.string(),
  /** grandTotal − paidAmount. */
  balance: z.string(),
  paymentStatus: billPaymentStatusSchema,
  lines: z.array(purchaseBillLineSchema),
});
export type PurchaseBill = z.infer<typeof purchaseBillSchema>;

export const purchaseBillRowSchema = purchaseBillSchema.omit({ lines: true });
export const purchaseBillListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'dueDate',
  'grandTotal',
]).extend({
  status: documentStatusSchema.optional(),
  supplierId: z.uuid().optional(),
});
export const purchaseBillListResponseSchema = listResponseSchema(purchaseBillRowSchema);

// ---------- purchase return ----------

export const purchaseReturnInputSchema = z.object({
  /** Supplier and warehouse come from the GRN. */
  goodsReceiptId: z.uuid('Choose the goods receipt.'),
  documentDate: requiredDateSchema,
  reason: optionalText(250),
  notes: documentNotesSchema,
  lines: linesSchema(
    enteredQtyInputSchema.extend({
      goodsReceiptLineId: z.uuid(),
      /** The bin the goods leave (the screen suggests the GRN line's bin). */
      binId: binIdInputSchema,
    }),
  ),
});
export type PurchaseReturnInput = z.input<typeof purchaseReturnInputSchema>;

export const purchaseReturnSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  supplier: supplierRefSchema,
  goodsReceipt: z.object({ id: z.uuid(), number: z.string() }),
  warehouse: codeNameRefSchema,
  reason: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.int(),
      item: documentItemRefSchema,
      bin: binRefSchema,
      ...lineQuantitiesSchema.shape,
      goodsReceiptLineId: z.uuid(),
    }),
  ),
});
export type PurchaseReturn = z.infer<typeof purchaseReturnSchema>;

export const purchaseReturnRowSchema = purchaseReturnSchema.omit({ lines: true });
export const purchaseReturnListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  supplierId: z.uuid().optional(),
});
export const purchaseReturnListResponseSchema = listResponseSchema(purchaseReturnRowSchema);

/** `GET /api/purchase/receipts/:id/returnable`: GRN lines with qty that can still be returned. */
export const goodsReceiptReturnableSchema = z.object({
  goodsReceipt: goodsReceiptRowSchema,
  lines: z.array(
    z.object({
      goodsReceiptLineId: z.uuid(),
      item: documentItemRefSchema,
      /** The GRN line's bin (null without bins): the suggested bin of the return line. */
      bin: binRefSchema,
      /** In the main unit. */
      returnableQty: z.string(),
      /** The GRN line's unit: suggest the return in it (`prefillUnit`, core/line-units.ts). */
      ...lineUnitSchema.shape,
    }),
  ),
});

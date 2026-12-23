/**
 * Sales order contract (owner-approved 2026-12-11). Optional step; never moves stock.
 *
 * - Customer, optional quotation (a SENT quotation of the same customer) and per line an optional
 *   quotation line; customer PO number (≤ 60) and date; expected delivery date; payment term.
 * - Priced lines in the item's main or second unit (`lineQuantitiesSchema`) + `deliveredQty`
 *   (≤ qty, both in the main unit), raised by posted delivery challans.
 * - Life cycle: DRAFT → CONFIRMED (on post: `SOR-MMYY-NNNN`) → PARTLY_DELIVERED / DELIVERED (set
 *   by challans) → CANCELLED (refused once anything was delivered). When the company does not
 *   require posting (`settings/sales-posting.ts`), a save answers a CONFIRMED order, which stays
 *   `editable` until a delivery challan or sales invoice refers to it.
 * - One quotation, one sales order (see quotation.ts).
 *
 * Routes under `/api/sales/orders`: the document routes (see quotation.ts) plus
 * `GET /:id/pending` (lines still to deliver, for a new challan).
 */
import { z } from 'zod';
import {
  documentItemRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentTotalsSchema,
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
import { optionalText } from '../masters/common.js';
import { salesCustomerRefSchema, postedDocumentRefSchema } from './sales-common.js';

export const SALES_ORDER_STATUSES = {
  DRAFT: 'Draft',
  CONFIRMED: 'Confirmed',
  PARTLY_DELIVERED: 'Partly delivered',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
} as const;
export const salesOrderStatusSchema = z.enum([
  'DRAFT',
  'CONFIRMED',
  'PARTLY_DELIVERED',
  'DELIVERED',
  'CANCELLED',
]);

export const salesOrderLineInputSchema = pricedLineInputSchema.extend({
  /** Set when the line comes from a quotation line. */
  quotationLineId: z.uuid().nullable().prefault(null),
});

export const salesOrderInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  quotationId: z.uuid().nullable().prefault(null),
  documentDate: requiredDateSchema,
  customerPoNo: optionalText(60),
  customerPoDate: optionalDateSchema,
  expectedDeliveryDate: optionalDateSchema,
  /** Prefilled from the customer; changeable. */
  paymentTermId: z.uuid().nullable().prefault(null),
  notes: documentNotesSchema,
  lines: linesSchema(salesOrderLineInputSchema),
});
export type SalesOrderInput = z.input<typeof salesOrderInputSchema>;

export const salesOrderLineSchema = pricedLineAmountsSchema.extend({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  ...lineQuantitiesSchema.shape,
  /** On posted delivery challans. */
  deliveredQty: z.string(),
  /** On draft delivery challans: not dispatched yet, but no longer free for another challan. */
  onDraftQty: z.string(),
  /** Ordered − delivered − on drafts: what a new challan can take. */
  pendingQty: z.string(),
  quotationLineId: z.uuid().nullable(),
});

export const salesOrderSchema = documentMetaSchema.extend({
  status: salesOrderStatusSchema,
  customer: salesCustomerRefSchema,
  quotation: postedDocumentRefSchema.nullable(),
  customerPoNo: z.string().nullable(),
  customerPoDate: z.iso.date().nullable(),
  expectedDeliveryDate: z.iso.date().nullable(),
  paymentTerm: nameRefSchema.nullable(),
  ...documentTotalsSchema.shape,
  lines: z.array(salesOrderLineSchema),
  /** `PATCH /:id` is allowed in its present state (the edit permission is checked separately). */
  editable: z.boolean(),
});
export type SalesOrder = z.infer<typeof salesOrderSchema>;

export const salesOrderRowSchema = salesOrderSchema.omit({ lines: true, editable: true });
export const salesOrderListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'grandTotal',
]).extend({
  status: salesOrderStatusSchema.optional(),
  customerId: z.uuid().optional(),
  quotationId: z.uuid().optional(),
});
export const salesOrderListResponseSchema = listResponseSchema(salesOrderRowSchema);

/**
 * `GET /api/sales/orders/:id/pending?exceptChallanId`: `exceptChallanId` is the draft challan being
 * edited, whose own quantities don't count as taken.
 */
export const salesOrderPendingQuerySchema = z.object({ exceptChallanId: z.uuid().optional() });

/** SO lines with qty still free for a challan: ordered − delivered − on draft challans. */
export const salesOrderPendingSchema = z.object({
  salesOrder: salesOrderRowSchema,
  lines: z.array(
    z.object({
      salesOrderLineId: z.uuid(),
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

/**
 * Delivery challan contract (owner-approved 2026-12-11). The sales document that moves stock OUT.
 *
 * - Customer, optional sales order (same customer, CONFIRMED or PARTLY_DELIVERED), warehouse
 *   (required), vehicle no (≤ 30), transporter (≤ 100).
 * - Quantity-only lines, each optionally against a sales order line (qty ≤ the line's pending
 *   qty, checked on save and again under lock on post). `returnedQty` = posted sales returns.
 * - Life cycle: DRAFT → POSTED (number `DCH-MMYY-NNNN`, stock OUT through the stock engine,
 *   negative stock blocked) → CANCELLED (stock back in; refused while a non-cancelled invoice or
 *   return refers to the challan).
 *
 * Routes under `/api/sales/delivery-challans`: the document routes (see quotation.ts) plus
 * `GET /:id/returnable` (lines that can still be returned, for a new sales return).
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
  linesSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { optionalText, quantitySchema } from '../masters/common.js';
import { salesCustomerRefSchema, postedDocumentRefSchema } from './sales-common.js';

export const deliveryChallanLineInputSchema = z.object({
  itemId: z.uuid('Choose an item.'),
  qty: quantitySchema.refine((value) => Number(value) > 0, 'Enter a quantity above 0.'),
  /** Set when delivering against a sales order line; qty can't exceed the line's pending qty. */
  salesOrderLineId: z.uuid().nullable().prefault(null),
  binId: binIdInputSchema,
});

export const deliveryChallanInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  salesOrderId: z.uuid().nullable().prefault(null),
  documentDate: requiredDateSchema,
  warehouseId: z.uuid('Choose a warehouse.'),
  vehicleNo: optionalText(30),
  transporter: optionalText(100),
  notes: documentNotesSchema,
  lines: linesSchema(deliveryChallanLineInputSchema),
});
export type DeliveryChallanInput = z.input<typeof deliveryChallanInputSchema>;

export const deliveryChallanLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  bin: binRefSchema,
  qty: z.string(),
  returnedQty: z.string(),
  salesOrderLineId: z.uuid().nullable(),
});

export const deliveryChallanSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  customer: salesCustomerRefSchema,
  salesOrder: postedDocumentRefSchema.nullable(),
  warehouse: codeNameRefSchema,
  vehicleNo: z.string().nullable(),
  transporter: z.string().nullable(),
  lines: z.array(deliveryChallanLineSchema),
});
export type DeliveryChallan = z.infer<typeof deliveryChallanSchema>;

export const deliveryChallanRowSchema = deliveryChallanSchema.omit({ lines: true });
export const deliveryChallanListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  customerId: z.uuid().optional(),
  salesOrderId: z.uuid().optional(),
});
export const deliveryChallanListResponseSchema = listResponseSchema(deliveryChallanRowSchema);

/** `GET /api/sales/delivery-challans/:id/returnable`: lines with qty that can still be returned. */
export const deliveryChallanReturnableSchema = z.object({
  deliveryChallan: deliveryChallanRowSchema,
  lines: z.array(
    z.object({
      deliveryChallanLineId: z.uuid(),
      item: documentItemRefSchema,
      /** The challan line's bin (null without bins): the suggested bin of the return line. */
      bin: binRefSchema,
      returnableQty: z.string(),
    }),
  ),
});

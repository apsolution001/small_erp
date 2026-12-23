/**
 * Sales return contract (owner-approved 2026-12-11). Goods back from the customer: stock IN.
 *
 * - Against one delivery challan (required, POSTED); the customer and warehouse are copied from
 *   the challan by the API. Reason ≤ 250.
 * - Quantity-only lines (no price, no GST) in the item's main or second unit, each against a challan line: qty ≤ delivered −
 *   already returned.
 * - Life cycle: DRAFT → POSTED (number `SRT-MMYY-NNNN`, stock IN into the challan's warehouse)
 *   → CANCELLED (stock reversed; refused when that would make stock negative).
 *
 * Routes under `/api/sales/returns`: the document routes (see quotation.ts).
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
  enteredQtyInputSchema,
  lineQuantitiesSchema,
  linesSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { optionalText } from '../masters/common.js';
import { salesCustomerRefSchema, postedDocumentRefSchema } from './sales-common.js';

export const salesReturnInputSchema = z.object({
  /** Customer and warehouse come from the challan. */
  deliveryChallanId: z.uuid('Choose the delivery challan.'),
  documentDate: requiredDateSchema,
  reason: optionalText(250),
  notes: documentNotesSchema,
  lines: linesSchema(
    enteredQtyInputSchema.extend({
      deliveryChallanLineId: z.uuid(),
      /** The bin the goods go back into (the screen suggests the challan line's bin). */
      binId: binIdInputSchema,
    }),
  ),
});
export type SalesReturnInput = z.input<typeof salesReturnInputSchema>;

export const salesReturnSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  customer: salesCustomerRefSchema,
  deliveryChallan: postedDocumentRefSchema,
  warehouse: codeNameRefSchema,
  reason: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lineNo: z.int(),
      item: documentItemRefSchema,
      bin: binRefSchema,
      ...lineQuantitiesSchema.shape,
      deliveryChallanLineId: z.uuid(),
    }),
  ),
});
export type SalesReturn = z.infer<typeof salesReturnSchema>;

export const salesReturnRowSchema = salesReturnSchema.omit({ lines: true });
export const salesReturnListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  customerId: z.uuid().optional(),
  deliveryChallanId: z.uuid().optional(),
});
export const salesReturnListResponseSchema = listResponseSchema(salesReturnRowSchema);

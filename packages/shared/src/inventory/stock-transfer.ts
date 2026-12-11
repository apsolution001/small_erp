/**
 * Stock Transfer contract (stock-movement skill: "OUT from one warehouse + IN to another, both rows
 * in one transaction"). Same life cycle as every document (`core/documents.ts`): DRAFT → POSTED
 * (`STR-MMYY-NNNN` from the document date; each line moves its quantity out of the FROM warehouse
 * and into the TO warehouse) → CANCELLED (reversed; refused when the moved stock was already used).
 *
 * Quantity only, no bins (not specified yet). The two warehouses must differ and belong to the
 * company; that rule is checked by the API (field error on `toWarehouseId`), like every rule that
 * needs the database.
 *
 * Routes under `/api/inventory/stock-transfers`: list, get, POST draft, PATCH draft, DELETE draft,
 * `POST /:id/post`, `POST /:id/cancel`, `GET /export`.
 */
import { z } from 'zod';
import {
  codeNameRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  linesSchema,
  qtyLineInputSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { documentStatusSchema } from '../purchase/purchase.js';
import { qtyLineSchema } from './inventory.js';

export const stockTransferInputSchema = z.object({
  documentDate: requiredDateSchema,
  fromWarehouseId: z.uuid('Choose the warehouse to move from.'),
  toWarehouseId: z.uuid('Choose the warehouse to move to.'),
  notes: documentNotesSchema,
  lines: linesSchema(qtyLineInputSchema),
});
export type StockTransferInput = z.input<typeof stockTransferInputSchema>;

export const stockTransferSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  fromWarehouse: codeNameRefSchema,
  toWarehouse: codeNameRefSchema,
  lines: z.array(qtyLineSchema),
});
export type StockTransfer = z.infer<typeof stockTransferSchema>;

export const stockTransferRowSchema = stockTransferSchema.omit({ lines: true });
export const stockTransferListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  fromWarehouseId: z.uuid().optional(),
  toWarehouseId: z.uuid().optional(),
});
export const stockTransferListResponseSchema = listResponseSchema(stockTransferRowSchema);

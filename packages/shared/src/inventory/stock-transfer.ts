/**
 * Stock Transfer contract (stock-movement skill: "OUT from one warehouse + IN to another, both rows
 * in one transaction"). Same life cycle as every document (`core/documents.ts`): DRAFT → POSTED
 * (`STR-MMYY-NNNN` from the document date; each line moves its quantity out of the FROM warehouse
 * and into the TO warehouse) → CANCELLED (reversed; refused when the moved stock was already used).
 *
 * Bins (REMAINING-WORK item 9): each line names the bin it leaves (`fromBinId`, when the FROM
 * warehouse uses bins) and the bin it enters (`toBinId`, when the TO warehouse uses bins). A
 * bin-to-bin move inside one warehouse is a transfer with the same warehouse on both sides; it is
 * allowed only in a warehouse that uses bins, and each line's two bins must differ. These rules
 * need the database, so the API checks them (field errors on `toWarehouseId` / the line's bins).
 *
 * Routes under `/api/inventory/stock-transfers`: list, get, POST draft, PATCH draft, DELETE draft,
 * `POST /:id/post`, `POST /:id/cancel`, `GET /export`.
 */
import { z } from 'zod';
import {
  binIdInputSchema,
  binRefSchema,
  codeNameRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentStatusSchema,
  linesSchema,
  qtyLineInputSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { qtyLineSchema } from './inventory.js';

export const stockTransferLineInputSchema = qtyLineInputSchema.extend({
  fromBinId: binIdInputSchema,
  toBinId: binIdInputSchema,
});

export const stockTransferInputSchema = z.object({
  documentDate: requiredDateSchema,
  fromWarehouseId: z.uuid('Choose the warehouse to move from.'),
  toWarehouseId: z.uuid('Choose the warehouse to move to.'),
  notes: documentNotesSchema,
  lines: linesSchema(stockTransferLineInputSchema),
});
export type StockTransferInput = z.input<typeof stockTransferInputSchema>;

export const stockTransferLineSchema = qtyLineSchema
  .omit({ bin: true })
  .extend({ fromBin: binRefSchema, toBin: binRefSchema });

export const stockTransferSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  fromWarehouse: codeNameRefSchema,
  toWarehouse: codeNameRefSchema,
  lines: z.array(stockTransferLineSchema),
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

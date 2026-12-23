/**
 * Inventory contracts (owner-approved 2026-12-09): Opening Stock and Stock Adjustment documents
 * (life cycle in `core/documents.ts`), and three reports over the stock ledger: Stock Ledger,
 * Stock on Hand, Low Stock.
 *
 * Routes: documents under `/api/inventory/<opening-stock|adjustments>` (list, get, POST draft,
 * PATCH draft, DELETE draft, `POST /:id/post`, `POST /:id/cancel`, export); reports
 * `GET /api/inventory/stock-ledger`, `/stock-on-hand`, `/low-stock` (+ `/low-stock/count` for the
 * menu badge), each with `/export` except the count.
 */
import { z } from 'zod';
import {
  binQtyLineInputSchema,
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
import { pageQuerySchema, listResponseSchema } from '../core/list.js';
import { itemTypeSchema } from '../masters/item.js';

// ---------- opening stock ----------

export const openingStockInputSchema = z.object({
  documentDate: requiredDateSchema,
  warehouseId: z.uuid('Choose a warehouse.'),
  notes: documentNotesSchema,
  lines: linesSchema(binQtyLineInputSchema),
});
export type OpeningStockInput = z.input<typeof openingStockInputSchema>;

/** A saved quantity-only line (opening stock, adjustment; adjustments add a direction). */
export const qtyLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  bin: binRefSchema,
  qty: z.string(),
});

export const openingStockSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  warehouse: codeNameRefSchema,
  lines: z.array(qtyLineSchema),
});
export type OpeningStock = z.infer<typeof openingStockSchema>;

export const openingStockRowSchema = openingStockSchema.omit({ lines: true });
export const openingStockListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  warehouseId: z.uuid().optional(),
});
export const openingStockListResponseSchema = listResponseSchema(openingStockRowSchema);

// ---------- stock adjustment ----------

export const ADJUSTMENT_REASONS = {
  DAMAGE: 'Damage',
  COUNT_DIFFERENCE: 'Count difference',
  EXPIRED: 'Expired',
  OTHER: 'Other',
} as const;
export const adjustmentReasonSchema = z.enum(['DAMAGE', 'COUNT_DIFFERENCE', 'EXPIRED', 'OTHER'], {
  error: 'Choose a reason.',
});
export const STOCK_DIRECTIONS = { IN: 'Add', OUT: 'Remove' } as const;
export const stockDirectionSchema = z.enum(['IN', 'OUT'], { error: 'Choose add or remove.' });

export const stockAdjustmentInputSchema = z.object({
  documentDate: requiredDateSchema,
  warehouseId: z.uuid('Choose a warehouse.'),
  reason: adjustmentReasonSchema,
  notes: documentNotesSchema,
  lines: linesSchema(binQtyLineInputSchema.extend({ direction: stockDirectionSchema })),
});
export type StockAdjustmentInput = z.input<typeof stockAdjustmentInputSchema>;

export const stockAdjustmentSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  warehouse: codeNameRefSchema,
  reason: adjustmentReasonSchema,
  lines: z.array(qtyLineSchema.extend({ direction: stockDirectionSchema })),
});
export type StockAdjustment = z.infer<typeof stockAdjustmentSchema>;

export const stockAdjustmentRowSchema = stockAdjustmentSchema.omit({ lines: true });
export const stockAdjustmentListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  warehouseId: z.uuid().optional(),
  reason: adjustmentReasonSchema.optional(),
});
export const stockAdjustmentListResponseSchema = listResponseSchema(stockAdjustmentRowSchema);

// ---------- reports ----------

/**
 * Stock Ledger: one item (required), optional warehouse, bin and date range; oldest first. A bin
 * filter needs its warehouse (the API checks the bin belongs to it).
 */
export const stockLedgerQuerySchema = pageQuerySchema(['postingDate']).extend({
  itemId: z.uuid('Choose an item.'),
  warehouseId: z.uuid().optional(),
  binId: z.uuid().optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
});

export const stockLedgerRowSchema = z.object({
  id: z.uuid(),
  postingDate: z.iso.date(),
  documentType: z.string(),
  documentId: z.uuid(),
  documentNumber: z.string().nullable(),
  warehouse: codeNameRefSchema,
  bin: binRefSchema,
  qtyIn: z.string(),
  qtyOut: z.string(),
  /** Running balance for the item (+ warehouse / bin when filtered) after this row. */
  balance: z.string(),
});

export const stockLedgerResponseSchema = listResponseSchema(stockLedgerRowSchema).extend({
  item: documentItemRefSchema,
  /** Balance before the first row of the filtered range. */
  openingBalance: z.string(),
});

/** Stock on Hand: item × warehouse (× bin in a warehouse that uses bins) quantities. */
export const stockOnHandQuerySchema = pageQuerySchema(['item', 'warehouse', 'bin', 'qty']).extend({
  itemType: itemTypeSchema.optional(),
  warehouseId: z.uuid().optional(),
  binId: z.uuid().optional(),
  belowReorder: z.stringbool().optional(),
});

export const stockOnHandRowSchema = z.object({
  item: documentItemRefSchema,
  warehouse: codeNameRefSchema,
  bin: binRefSchema,
  qty: z.string(),
  reorderLevel: z.string(),
  /** The item's maximum stock level across all warehouses; 0 = none. */
  maxStockLevel: z.string(),
  /** Total of the item across all warehouses is below its reorder level. */
  belowReorder: z.boolean(),
  /** Total of the item across all warehouses is above its maximum stock level (never when 0). */
  aboveMaximum: z.boolean(),
});
export const stockOnHandResponseSchema = listResponseSchema(stockOnHandRowSchema);

/** Low Stock: active items whose stock across ALL warehouses is below their reorder level. */
export const lowStockQuerySchema = pageQuerySchema(['item', 'shortage']);
export const lowStockRowSchema = z.object({
  item: documentItemRefSchema,
  totalQty: z.string(),
  reorderLevel: z.string(),
  shortage: z.string(),
  /**
   * From the item: who to buy it from, the least worth ordering (0 = none) and the days the
   * supplier needs to deliver (0 = not set).
   */
  defaultSupplier: codeNameRefSchema.nullable(),
  minOrderQty: z.string(),
  leadTimeDays: z.int(),
});
export const lowStockResponseSchema = listResponseSchema(lowStockRowSchema);
export const lowStockCountSchema = z.object({ count: z.int().nonnegative() });

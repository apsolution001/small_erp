/**
 * Bin master (REMAINING-WORK item 9, decided by the ERP standard: Odoo / ERPNext / SAP storage
 * bins). A bin is a place inside a warehouse that uses bins. One level only: the code carries the
 * location, e.g. `A-01-03` (aisle A, rack 01, shelf 03), unique within its warehouse (any case).
 *
 * - The warehouse is chosen when the bin is created and never changes (stock already sits there).
 * - A bin holding stock can't be deactivated (checked by the API).
 * - Like every master, a bin is never deleted: an unused one is simply deactivated.
 *
 * Routes under `/api/inventory/bins`: list (+ `warehouseId` filter), get, POST, PATCH,
 * `POST /:id/deactivate|activate`, export, and `GET /options?warehouseId=` for the stock line
 * dropdowns (its `usesBins` tells a form whether to show the bin field at all).
 */
import { z } from 'zod';
import { codeNameRefSchema } from '../core/documents.js';
import {
  listQuerySchema,
  listResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
} from '../core/list.js';
import { masterCodeSchema, masterNameSchema, recordMetaSchema } from '../masters/common.js';

export const binInputSchema = z.object({
  warehouseId: z.uuid('Choose a warehouse.'),
  code: masterCodeSchema,
  name: masterNameSchema,
});
export type BinInput = z.input<typeof binInputSchema>;

export const binSchema = z.object({
  id: z.uuid(),
  warehouse: codeNameRefSchema,
  code: z.string(),
  name: z.string(),
  ...recordMetaSchema.shape,
});
export type Bin = z.infer<typeof binSchema>;

export const binListQuerySchema = listQuerySchema(['code', 'name', 'warehouse']).extend({
  warehouseId: z.uuid().optional(),
});
export const binListResponseSchema = listResponseSchema(binSchema);

/** Dropdown of one warehouse's active bins (`include` adds a saved, maybe inactive, one). */
export const binOptionsQuerySchema = optionsQuerySchema.extend({
  warehouseId: z.uuid('Choose a warehouse.'),
});
export const binOptionsResponseSchema = optionsResponseSchema.extend({
  /** False: the warehouse keeps no bins, so stock lines in it take no bin. */
  usesBins: z.boolean(),
});
export type BinOptionsResponse = z.infer<typeof binOptionsResponseSchema>;

import { z } from 'zod';
import { gstRateSchema, hsnSchema } from '../core/india.js';
import { listQuerySchema, listResponseSchema, optionsQuerySchema } from '../core/list.js';
import {
  masterCodeSchema,
  masterNameSchema,
  moneySchema,
  optionalText,
  quantitySchema,
  requiredNumber,
  recordMetaSchema,
} from './common.js';

/** Fixed backend list (owner decision): users pick, never add. */
export const ITEM_TYPES = {
  RM: 'Raw material',
  FG: 'Finished good',
  SCRAP: 'Scrap',
} as const;
export type ItemType = keyof typeof ITEM_TYPES;
export const itemTypeSchema = z.enum(['RM', 'FG', 'SCRAP'], { error: 'Choose an item type.' });

/** Item master: HSN, GST rate, UOM and prices live here (no separate Tax/HSN or Price List). */
export const itemInputSchema = z.object({
  code: masterCodeSchema,
  name: masterNameSchema,
  itemType: itemTypeSchema,
  uomId: z.uuid('Choose a unit.'),
  hsnCode: hsnSchema.prefault(''),
  gstRate: requiredNumber('Choose a GST rate.').pipe(gstRateSchema),
  salePrice: moneySchema.prefault('0'),
  purchasePrice: moneySchema.prefault('0'),
  reorderLevel: quantitySchema.prefault('0'),
  description: optionalText(500),
});
export type ItemInput = z.input<typeof itemInputSchema>;

export const itemSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  itemType: itemTypeSchema,
  uom: z.object({ id: z.uuid(), code: z.string(), name: z.string(), decimals: z.int() }),
  hsnCode: z.string().nullable(),
  gstRate: z.number(),
  salePrice: z.string(),
  purchasePrice: z.string(),
  reorderLevel: z.string(),
  description: z.string().nullable(),
  ...recordMetaSchema.shape,
});
export type Item = z.infer<typeof itemSchema>;

export const itemListQuerySchema = listQuerySchema(['code', 'name', 'itemType']).extend({
  itemType: itemTypeSchema.optional(),
});
export const itemListResponseSchema = listResponseSchema(itemSchema);

/**
 * Item dropdown (`GET /masters/items/options`): the common options query plus an optional item type,
 * so a picker can offer only FG, RM or SCRAP items (Daily Production sections).
 */
export const itemOptionsQuerySchema = optionsQuerySchema.extend({
  itemType: itemTypeSchema.optional(),
});

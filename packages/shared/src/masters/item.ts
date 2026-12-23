import { z } from 'zod';
import { codeNameRefSchema } from '../core/documents.js';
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

/** Fixed backend list (owner, 2026-12-23). Every type but TAXABLE has a GST rate of 0. */
export const ITEM_TAX_TYPES = {
  TAXABLE: 'Taxable',
  NIL_RATED: 'Nil-rated',
  EXEMPT: 'Exempt',
  NON_GST: 'Non-GST',
} as const;
export type ItemTaxType = keyof typeof ITEM_TAX_TYPES;
export const itemTaxTypeSchema = z.enum(['TAXABLE', 'NIL_RATED', 'EXEMPT', 'NON_GST'], {
  error: 'Choose a tax type.',
});

/**
 * Item master: HSN, GST rate, UOM and prices live here (no separate Tax/HSN or Price List).
 *
 * The API also checks: a new item, or a changed rate, takes one of `CURRENT_GST_RATES`; only a
 * TAXABLE item has a rate above 0; a barcode is used by one item of the company; the quantities
 * use no more decimals than the unit allows. An empty HSN code is only a warning on the web.
 *
 * The photo has its own routes: `PUT` (multipart field `photo`: PNG, JPEG or WebP up to 1 MB),
 * `DELETE` (both `masters.item.edit`) and `GET /api/masters/items/:id/photo` (`masters.item.view`).
 */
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
  taxType: itemTaxTypeSchema.prefault('TAXABLE'),
  /** Who the item is usually bought from (shown on the Low stock report). */
  defaultSupplierId: z.uuid().nullable().prefault(null),
  /** Smallest quantity worth ordering, in the item's unit; 0 = none. A purchase order only warns. */
  minOrderQty: quantitySchema.prefault('0'),
  /** Prefills the warehouse of a new stock document; changeable there. */
  defaultWarehouseId: z.uuid().nullable().prefault(null),
  brand: optionalText(80),
  partNumber: optionalText(60),
  /** Found by the item search, so a scanner can pick the item. */
  barcode: optionalText(50),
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
  taxType: itemTaxTypeSchema,
  defaultSupplier: codeNameRefSchema.nullable(),
  minOrderQty: z.string(),
  defaultWarehouse: codeNameRefSchema.nullable(),
  brand: z.string().nullable(),
  partNumber: z.string().nullable(),
  barcode: z.string().nullable(),
  /** When the photo last changed; null = no photo. */
  photoUpdatedAt: z.iso.datetime({ offset: true }).nullable(),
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

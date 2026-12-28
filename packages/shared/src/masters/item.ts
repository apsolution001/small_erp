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

/** Main units in one second unit: above 0, up to 3 decimals. Empty text or null → null. */
const secondUomFactorSchema = z
  .string()
  .nullable()
  .transform((value) => (value === null || value.trim() === '' ? null : value))
  .pipe(quantitySchema.refine((value) => Number(value) > 0, 'Enter a number above 0.').nullable())
  .prefault(null);

/** Whole days from 0 to 365; an empty text or a missing value is 0 (not set). */
const leadTimeDaysSchema = z
  .preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? 0 : value),
    requiredNumber('Enter the number of days.').pipe(
      z.int('Use whole days.').min(0, 'Use 0 to 365 days.').max(365, 'Use 0 to 365 days.'),
    ),
  )
  .prefault(0);

/** The second unit and its factor go together, and the unit is not the main one. */
function checkSecondUnit(
  item: { uomId: string; secondUomId: string | null; secondUomFactor: string | null },
  ctx: z.RefinementCtx,
): void {
  const issue = (path: 'secondUomId' | 'secondUomFactor', message: string) => {
    ctx.addIssue({ code: 'custom', path: [path], message });
  };
  if (item.secondUomId === null) {
    if (item.secondUomFactor !== null) issue('secondUomId', 'Choose the second unit.');
    return;
  }
  if (item.secondUomFactor === null) {
    issue('secondUomFactor', 'Enter how many main units the second unit holds.');
  }
  if (item.secondUomId === item.uomId) {
    issue('secondUomId', 'Choose a unit other than the main unit.');
  }
}

/**
 * Item master: HSN, GST rate, UOM and prices live here (no separate Tax/HSN or Price List).
 *
 * The API also checks: a new item, or a changed rate, takes one of `CURRENT_GST_RATES`; only a
 * TAXABLE item has a rate above 0; a barcode is used by one item of the company; the quantities
 * use no more decimals than the unit allows; the maximum stock level is not below the reorder level
 * (0 = not set, for both); the second unit is another active unit and its factor
 * fits the main unit's decimals. An empty HSN code is only a warning on the web.
 *
 * The photo has its own routes: `PUT` (multipart field `photo`: PNG, JPEG or WebP up to 1 MB),
 * `DELETE` (both `masters.item.edit`) and `GET /api/masters/items/:id/photo` (`masters.item.view`).
 */
export const itemInputSchema = z
  .object({
    code: masterCodeSchema,
    name: masterNameSchema,
    itemType: itemTypeSchema,
    /** Can be chosen on a sales order. Turning it off never touches saved orders. */
    isSales: z.boolean().prefault(true),
    /** Can be chosen on a purchase order. Turning it off never touches saved orders. */
    isPurchase: z.boolean().prefault(true),
    uomId: z.uuid('Choose a unit.'),
    hsnCode: hsnSchema.prefault(''),
    gstRate: requiredNumber('Choose a GST rate.').pipe(gstRateSchema),
    salePrice: moneySchema.prefault('0'),
    purchasePrice: moneySchema.prefault('0'),
    reorderLevel: quantitySchema.prefault('0'),
    /** Most stock worth keeping, in the item's unit; 0 = none. Never below the reorder level. */
    maxStockLevel: quantitySchema.prefault('0'),
    description: optionalText(500),
    taxType: itemTaxTypeSchema.prefault('TAXABLE'),
    /** Who the item is usually bought from (shown on the Low stock report). */
    defaultSupplierId: z.uuid().nullable().prefault(null),
    /** Smallest quantity worth ordering, in the item's unit; 0 = none. A purchase order only warns. */
    minOrderQty: quantitySchema.prefault('0'),
    /** Days the supplier usually needs to deliver (shown on the Low stock report); 0 = not set. */
    leadTimeDays: leadTimeDaysSchema,
    /** Prefills the warehouse of a new stock document; changeable there. */
    defaultWarehouseId: z.uuid().nullable().prefault(null),
    brand: optionalText(80),
    partNumber: optionalText(60),
    size: optionalText(100),
    materialGrade: optionalText(60),
    /** Kilograms of one main unit, for information only; 0 = not set. */
    weightPerUnit: quantitySchema.prefault('0'),
    /** Found by the item search, so a scanner can pick the item. */
    barcode: optionalText(50),
    /**
     * A second unit the item is bought or sold in (BOX). Both fields or neither. Purchase and sales
     * lines may use it; prices, stock, stock levels and minimum order quantity stay in the main unit.
     */
    secondUomId: z.uuid('Choose a unit.').nullable().prefault(null),
    /** How many main units one second unit holds ("12"); empty text or null = none. */
    secondUomFactor: secondUomFactorSchema,
  })
  .superRefine(checkSecondUnit);
export type ItemInput = z.input<typeof itemInputSchema>;

const itemUomRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  decimals: z.int(),
});

export const itemSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  itemType: itemTypeSchema,
  isSales: z.boolean(),
  isPurchase: z.boolean(),
  uom: itemUomRefSchema,
  hsnCode: z.string().nullable(),
  gstRate: z.number(),
  salePrice: z.string(),
  purchasePrice: z.string(),
  reorderLevel: z.string(),
  maxStockLevel: z.string(),
  description: z.string().nullable(),
  taxType: itemTaxTypeSchema,
  defaultSupplier: codeNameRefSchema.nullable(),
  minOrderQty: z.string(),
  leadTimeDays: z.int(),
  defaultWarehouse: codeNameRefSchema.nullable(),
  brand: z.string().nullable(),
  partNumber: z.string().nullable(),
  size: z.string().nullable(),
  materialGrade: z.string().nullable(),
  weightPerUnit: z.string(),
  barcode: z.string().nullable(),
  /** Null when the item has only its main unit (`uom`). */
  secondUom: itemUomRefSchema.nullable(),
  /** Main units in one second unit ("12.000"); null exactly when `secondUom` is. */
  secondUomFactor: z.string().nullable(),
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
 * so a picker can offer only FG, RM or SCRAP items (Daily Production sections). `isSales=true` offers
 * only sales items (sales order), `isPurchase=true` only purchase items (purchase order).
 */
export const itemOptionsQuerySchema = optionsQuerySchema.extend({
  itemType: itemTypeSchema.optional(),
  isSales: z.literal('true').optional(),
  isPurchase: z.literal('true').optional(),
  /**
   * Only items with stock above 0: in `warehouseId` (all its bins), or in any active warehouse
   * without it.
   */
  inStock: z.literal('true').optional(),
  /** Used only with `inStock`. */
  warehouseId: z.uuid().optional(),
});

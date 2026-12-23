/**
 * Item form values ⇄ API: what the form holds (the text the user typed) and the request body built
 * from it. Pure, unit-tested; the backend trims, upper-cases and validates everything.
 */
import type { Item, ItemInput } from '@erp/shared';

export interface ItemFormValues {
  code: string;
  name: string;
  itemType: string;
  uomId: string;
  description: string;
  brand: string;
  partNumber: string;
  barcode: string;
  hsnCode: string;
  taxType: string;
  gstRate: string;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  minOrderQty: string;
  /** `''` = none. */
  defaultSupplierId: string;
  /** `''` = none. */
  defaultWarehouseId: string;
}

/**
 * A new item: amounts and the tax type start at the backend's own defaults (0 and Taxable, the
 * shared schema's `prefault`); type, unit and GST rate start empty so the user must choose them.
 */
export function emptyItemValues(code: string): ItemFormValues {
  return {
    code,
    name: '',
    itemType: '',
    uomId: '',
    description: '',
    brand: '',
    partNumber: '',
    barcode: '',
    hsnCode: '',
    taxType: 'TAXABLE',
    gstRate: '',
    salePrice: '0',
    purchasePrice: '0',
    reorderLevel: '0',
    minOrderQty: '0',
    defaultSupplierId: '',
    defaultWarehouseId: '',
  };
}

/** Field names, for mapping the backend's field errors onto the form. */
export const ITEM_FORM_FIELDS: readonly string[] = Object.keys(emptyItemValues(''));

export function toItemFormValues(item: Item): ItemFormValues {
  return {
    code: item.code,
    name: item.name,
    itemType: item.itemType,
    uomId: item.uom.id,
    description: item.description ?? '',
    brand: item.brand ?? '',
    partNumber: item.partNumber ?? '',
    barcode: item.barcode ?? '',
    hsnCode: item.hsnCode ?? '',
    taxType: item.taxType,
    gstRate: String(item.gstRate),
    salePrice: item.salePrice,
    purchasePrice: item.purchasePrice,
    reorderLevel: item.reorderLevel,
    minOrderQty: item.minOrderQty,
    defaultSupplierId: item.defaultSupplier?.id ?? '',
    defaultWarehouseId: item.defaultWarehouse?.id ?? '',
  };
}

/** An emptied amount is left out, so the backend's default (0) applies: these are all optional. */
function amountOrDefault(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

/**
 * The request body (POST, and PATCH, which takes the full input too). A GST rate not chosen is left
 * out rather than sent as `''`, so the backend answers a field error on `gstRate` and a 0% rate the
 * user never picked is never saved. A supplier or warehouse not chosen is `null` (none).
 */
export function toItemInput(values: ItemFormValues): ItemInput {
  return {
    ...values,
    // Not a client check: the backend validates both lists; the casts only type the chosen text.
    itemType: values.itemType as ItemInput['itemType'],
    taxType: values.taxType as ItemInput['taxType'],
    gstRate: values.gstRate === '' ? undefined : values.gstRate,
    salePrice: amountOrDefault(values.salePrice),
    purchasePrice: amountOrDefault(values.purchasePrice),
    reorderLevel: amountOrDefault(values.reorderLevel),
    minOrderQty: amountOrDefault(values.minOrderQty),
    defaultSupplierId: values.defaultSupplierId === '' ? null : values.defaultSupplierId,
    defaultWarehouseId: values.defaultWarehouseId === '' ? null : values.defaultWarehouseId,
  };
}

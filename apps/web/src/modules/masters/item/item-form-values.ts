/**
 * Item form values ⇄ API: what the form holds (the text the user typed) and the request body built
 * from it. Pure, unit-tested; the backend trims, upper-cases and validates everything.
 */
import type { Item, ItemInput } from '@erp/shared';
import { formatQuantity } from '@/components/document/document-format';

export interface ItemFormValues {
  code: string;
  name: string;
  itemType: string;
  /** Can be chosen on a sales order. */
  isSales: boolean;
  /** Can be chosen on a purchase order. */
  isPurchase: boolean;
  uomId: string;
  /** `''` = none. */
  secondUomId: string;
  /** Main units in one second unit; `''` without a second unit. */
  secondUomFactor: string;
  description: string;
  brand: string;
  partNumber: string;
  size: string;
  materialGrade: string;
  /** Kilograms of one main unit; 0 = not set. */
  weightPerUnit: string;
  barcode: string;
  hsnCode: string;
  taxType: string;
  gstRate: string;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  /** 0 = none. */
  maxStockLevel: string;
  minOrderQty: string;
  /** Whole days; 0 = not set. */
  leadTimeDays: string;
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
    isSales: true,
    isPurchase: true,
    uomId: '',
    secondUomId: '',
    secondUomFactor: '',
    description: '',
    brand: '',
    partNumber: '',
    size: '',
    materialGrade: '',
    weightPerUnit: '0',
    barcode: '',
    hsnCode: '',
    taxType: 'TAXABLE',
    gstRate: '',
    salePrice: '0',
    purchasePrice: '0',
    reorderLevel: '0',
    maxStockLevel: '0',
    minOrderQty: '0',
    leadTimeDays: '0',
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
    isSales: item.isSales,
    isPurchase: item.isPurchase,
    uomId: item.uom.id,
    secondUomId: item.secondUom?.id ?? '',
    secondUomFactor: item.secondUomFactor === null ? '' : formatQuantity(item.secondUomFactor, 0),
    description: item.description ?? '',
    brand: item.brand ?? '',
    partNumber: item.partNumber ?? '',
    size: item.size ?? '',
    materialGrade: item.materialGrade ?? '',
    weightPerUnit: item.weightPerUnit,
    barcode: item.barcode ?? '',
    hsnCode: item.hsnCode ?? '',
    taxType: item.taxType,
    gstRate: String(item.gstRate),
    salePrice: item.salePrice,
    purchasePrice: item.purchasePrice,
    reorderLevel: item.reorderLevel,
    maxStockLevel: item.maxStockLevel,
    minOrderQty: item.minOrderQty,
    leadTimeDays: String(item.leadTimeDays),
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
 * user never picked is never saved. A supplier, warehouse or second unit not chosen is `null` (none);
 * the second unit and its size are always sent, because leaving them out would clear them.
 */
export function toItemInput(values: ItemFormValues): ItemInput {
  return {
    ...values,
    secondUomId: values.secondUomId === '' ? null : values.secondUomId,
    secondUomFactor: values.secondUomFactor.trim() === '' ? null : values.secondUomFactor,
    // Not a client check: the backend validates both lists; the casts only type the chosen text.
    itemType: values.itemType as ItemInput['itemType'],
    taxType: values.taxType as ItemInput['taxType'],
    gstRate: values.gstRate === '' ? undefined : values.gstRate,
    salePrice: amountOrDefault(values.salePrice),
    purchasePrice: amountOrDefault(values.purchasePrice),
    reorderLevel: amountOrDefault(values.reorderLevel),
    maxStockLevel: amountOrDefault(values.maxStockLevel),
    minOrderQty: amountOrDefault(values.minOrderQty),
    leadTimeDays: amountOrDefault(values.leadTimeDays),
    weightPerUnit: amountOrDefault(values.weightPerUnit),
    defaultSupplierId: values.defaultSupplierId === '' ? null : values.defaultSupplierId,
    defaultWarehouseId: values.defaultWarehouseId === '' ? null : values.defaultWarehouseId,
  };
}

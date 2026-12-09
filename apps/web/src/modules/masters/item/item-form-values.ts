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
  hsnCode: string;
  gstRate: string;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  description: string;
}

/** Field names, for mapping the backend's field errors onto the form. */
export const ITEM_FORM_FIELDS = [
  'code',
  'name',
  'itemType',
  'uomId',
  'hsnCode',
  'gstRate',
  'salePrice',
  'purchasePrice',
  'reorderLevel',
  'description',
] as const satisfies readonly (keyof ItemFormValues)[];

/**
 * A new item: amounts start at the backend's own default (0, the shared schema's `prefault`); type,
 * unit and GST rate start empty so the user must choose them.
 */
export function emptyItemValues(code: string): ItemFormValues {
  return {
    code,
    name: '',
    itemType: '',
    uomId: '',
    hsnCode: '',
    gstRate: '',
    salePrice: '0',
    purchasePrice: '0',
    reorderLevel: '0',
    description: '',
  };
}

export function toItemFormValues(item: Item): ItemFormValues {
  return {
    code: item.code,
    name: item.name,
    itemType: item.itemType,
    uomId: item.uom.id,
    hsnCode: item.hsnCode ?? '',
    gstRate: String(item.gstRate),
    salePrice: item.salePrice,
    purchasePrice: item.purchasePrice,
    reorderLevel: item.reorderLevel,
    description: item.description ?? '',
  };
}

/**
 * The request body (POST, and PATCH, which takes the full input too). A GST rate not chosen is left
 * out rather than sent as `''`: the shared schema coerces `''` to the number 0, which would save a
 * 0% rate the user never picked; left out, the backend answers a field error on `gstRate`.
 */
export function toItemInput(values: ItemFormValues): ItemInput {
  return {
    ...values,
    // Not a client check: the backend validates the type; the cast only types the chosen text.
    itemType: values.itemType as ItemInput['itemType'],
    gstRate: values.gstRate === '' ? undefined : values.gstRate,
  };
}

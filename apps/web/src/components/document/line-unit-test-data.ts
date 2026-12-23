/**
 * An item stocked in pieces and also bought or sold in boxes of 12, and the unit part of answer
 * lines in either unit. Test-only: imported by `*.test.ts(x)` files, never by the app.
 */
import type { Item } from '@erp/shared';
import type { DocumentItemRef } from './document-items';
import type { AnswerUnitLine, LineUnit } from './document-line-units';

export const PCS = {
  id: '1f0e9d8c-7b6a-4958-8473-625140302010',
  code: 'PCS',
  name: 'Pieces',
  decimals: 0,
};
export const BOX = {
  id: '2a1b0c9d-8e7f-4a6b-9c5d-4e3f2a1b0c9d',
  code: 'BOX',
  name: 'Box',
  decimals: 0,
};

/** Bought at 10.00 and sold at 15.00 per piece, in boxes of 12; minimum order 24 pieces. */
export const NAIL_ITEM: Item = {
  id: '4b5c6d7e-8f9a-4b0c-9d1e-2f3a4b5c6d7e',
  code: 'ITEM-0007',
  name: 'Wire nail',
  itemType: 'RM',
  isSales: true,
  isPurchase: true,
  uom: PCS,
  hsnCode: '7317',
  gstRate: 18,
  salePrice: '15.00',
  purchasePrice: '10.00',
  reorderLevel: '0.000',
  maxStockLevel: '0.000',
  description: null,
  taxType: 'TAXABLE',
  defaultSupplier: null,
  minOrderQty: '24.000',
  leadTimeDays: 0,
  defaultWarehouse: null,
  brand: null,
  partNumber: null,
  size: null,
  materialGrade: null,
  weightPerUnit: '0.000',
  barcode: null,
  secondUom: BOX,
  secondUomFactor: '12.000',
  photoUpdatedAt: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

/** Another item, in pieces only. */
export const SCREW_ITEM: Item = {
  ...NAIL_ITEM,
  id: '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f',
  code: 'ITEM-0008',
  name: 'Wood screw',
  purchasePrice: '3.00',
  minOrderQty: '0.000',
  secondUom: null,
  secondUomFactor: null,
};

/** The nail as a document line names it. */
export const NAIL: DocumentItemRef = {
  id: NAIL_ITEM.id,
  code: NAIL_ITEM.code,
  name: NAIL_ITEM.name,
  uomCode: PCS.code,
  uomDecimals: PCS.decimals,
};

/** The unit of an answer line in the item's main unit. */
export function mainUnitOf(
  item: DocumentItemRef,
): Pick<AnswerUnitLine, 'enteredUom' | 'uomFactor'> {
  return {
    enteredUom: { id: PCS.id, code: item.uomCode, decimals: item.uomDecimals },
    uomFactor: '1.000',
  };
}

/** Item, quantity and unit of an answer line in the item's main unit. */
export function inMainUnit(item: DocumentItemRef, qty: string) {
  return { item, qty, enteredQty: qty, ...mainUnitOf(item) };
}

/** The unit of an answer line in boxes of 12. */
export const IN_BOXES: Pick<AnswerUnitLine, 'enteredUom' | 'uomFactor'> = {
  enteredUom: { id: BOX.id, code: BOX.code, decimals: BOX.decimals },
  uomFactor: '12.000',
};

/** Two boxes of 12 nails, as every purchase and sales answer gives them. */
export const TWO_BOXES = { item: NAIL, qty: '24.000', enteredQty: '2.000', ...IN_BOXES };

/** The box as a line offers it, holding `uomFactor` pieces. */
export function boxUnit(uomFactor = '12.000'): LineUnit {
  return { uomId: BOX.id, code: BOX.code, decimals: BOX.decimals, uomFactor };
}

/** The main unit as a line offers it. */
export const PIECE_UNIT: LineUnit = { uomId: null, code: 'PCS', decimals: 0, uomFactor: '1' };

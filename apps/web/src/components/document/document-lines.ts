/**
 * The line column sets of `DocumentLinesEditor` and their empty rows. Pure.
 *
 *   qty            item, quantity                                   GRN, challan, opening stock
 *   qty-direction  item, add / remove, quantity                     stock adjustment
 *   priced         item, quantity, rate, discount %, GST %, amount  PO, purchase bill
 *
 * Purchase and sales lines also hold the unit the quantity is entered in (`uomId`, see
 * `document-line-units.ts`); stock documents (opening stock, adjustment …) use the main unit only.
 *
 * Form values are the TEXT the user typed (amounts and quantities travel as strings, the GST rate
 * as the select's string); the backend parses and validates (`pricedLineInputSchema` …).
 */

import type { RateBasis } from './document-line-units';

export type DocumentLineMode = 'qty' | 'qty-direction' | 'priced';

/** The fields every line has. */
export interface QtyLineValues {
  itemId: string;
  qty: string;
}

export interface DirectionLineValues extends QtyLineValues {
  /** `IN` / `OUT` (`STOCK_DIRECTIONS`), `''` until chosen. */
  direction: string;
}

/** A purchase or sales line: `qty` is as entered, in the unit `uomId`. */
export interface EnteredQtyLineValues extends QtyLineValues {
  /** `null` = the item's main unit. */
  uomId: string | null;
}

export interface PricedLineValues extends EnteredQtyLineValues {
  /** Per the unit `uomId`. */
  rate: string;
  /** The price `rate` was filled from; `null` once the user typed in the rate. Never sent. */
  rateBasis: RateBasis | null;
  discountPct: string;
  /** `'18'`, `''` until chosen (prefilled from the item). */
  gstRate: string;
}

/** Any line the editor can show (a screen's line type may add link ids, e.g. `purchaseOrderLineId`). */
export type DocumentLineValues = QtyLineValues & Partial<DirectionLineValues & PricedLineValues>;

/** Line fields that have a cell, per mode (also the error targets, see `documentFormErrors`). */
export const LINE_FIELDS: Readonly<Record<DocumentLineMode, readonly string[]>> = {
  qty: ['itemId', 'qty'],
  'qty-direction': ['itemId', 'direction', 'qty'],
  priced: ['itemId', 'qty', 'uomId', 'rate', 'discountPct', 'gstRate'],
};

/** The `qty` fields of a purchase or sales document, whose lines also have a unit. */
export const ENTERED_QTY_LINE_FIELDS: readonly string[] = [...LINE_FIELDS.qty, 'uomId'];

export function emptyQtyLine(): QtyLineValues {
  return { itemId: '', qty: '' };
}

/** A quantity line with its bin (`''` = none; only shown when the warehouse uses bins). */
export interface BinQtyLineValues extends QtyLineValues {
  binId: string;
}

export function emptyBinQtyLine(): BinQtyLineValues {
  return { itemId: '', qty: '', binId: '' };
}

export function emptyDirectionLine(): DirectionLineValues {
  return { itemId: '', direction: '', qty: '' };
}

/** Discount starts at `0` (the shared schema's default); rate and GST are filled per item. */
export function emptyPricedLine(): PricedLineValues {
  return {
    itemId: '',
    qty: '',
    uomId: null,
    rate: '',
    rateBasis: null,
    discountPct: '0',
    gstRate: '',
  };
}

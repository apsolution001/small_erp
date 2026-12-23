/**
 * The unit a purchase or sales line is entered in: the item's main unit or its second one (stock in
 * PCS, bought or sold in BOX of 12). A line stores
 * - `qty`: ALWAYS in the main unit; stock, pending, delivered, returned and billed quantities use it;
 * - `enteredQty`, `enteredUomId`, `uomFactor`: what the user entered. `rate` is per that unit, so
 *   money is `enteredQty` × `rate` (`document-lines.ts`), never `qty` × `rate`.
 *
 * Where the factor comes from (never the request), first match for the line's item and unit:
 * 1. the source line it refers to (PO line of a GRN, challan line of an invoice …), so a box on
 *    the order is the same box on the delivery and the bill, even if the item changed in between;
 * 2. the line already saved on the document being edited;
 * 3. the item: 1 for its main unit, its current factor for its second unit.
 * Any other unit is refused (`unit_not_of_item`). A line without a unit is in the main unit.
 *
 * Quantities are never rounded: one that does not fit the unit entered, or the main unit once
 * converted, is a field error on the line's `qty`.
 */
import { toMainQty } from '@erp/shared';
import type { FieldIssue } from '../../core/http/app-error.js';
import { decimalsMessage, toScale, usedDecimals } from '../masters/item/item.service.js';

/** Database scale of quantities and factors: `numeric(15,3)`. */
export const QTY_SCALE = 3;
/** Digits before the point that `numeric(15,3)` holds. */
const MAX_WHOLE_DIGITS = 12;
export const MAIN_UNIT_FACTOR = '1.000';

/** The quantity columns of a line, in canonical text ("2.000"). */
export interface LineUnitValues {
  /** In the item's main unit. */
  qty: string;
  enteredQty: string;
  enteredUomId: string;
  uomFactor: string;
}

/** The same, read back with the entered unit's code and decimals (`lineUnitColumns`). */
export interface LineUnitRow extends LineUnitValues {
  enteredUomCode: string;
  enteredUomDecimals: number;
}

/** The unit part of a stored line: a source line, or a line saved on the document itself. */
export type UnitSnapshot = Omit<LineUnitRow, 'qty' | 'enteredQty'> & { itemId: string };

/** A line saved on the document being edited, with the source line it refers to (if any). */
export type SavedUnitLine = UnitSnapshot & { sourceLineId?: string | null };

/** The units of an item (`DocumentItem`). */
export interface ItemUnits {
  code: string;
  uomId: string;
  uomCode: string;
  uomDecimals: number;
  secondUom: { id: string; code: string; decimals: number } | null;
  secondUomFactor: string | null;
}

/** A line as the request sends it. */
export interface UnitLine {
  itemId: string;
  qty: string;
  uomId: string | null;
  sourceLineId?: string | null;
}

export interface UnitReferences {
  items: ReadonlyMap<string, ItemUnits>;
  /** Source lines by id (`loadSourceUnits`). */
  sources?: ReadonlyMap<string, UnitSnapshot> | undefined;
  saved?: readonly SavedUnitLine[] | undefined;
}

interface ChosenUnit {
  id: string;
  code: string;
  decimals: number;
  factor: string;
}

/** The unit as the source line, else the saved document, holds it for this item. */
function snapshotOf(line: UnitLine, uomId: string, refs: UnitReferences): UnitSnapshot | undefined {
  const matches = (unit: UnitSnapshot) =>
    unit.itemId === line.itemId && unit.enteredUomId === uomId;
  const sourceLineId = line.sourceLineId ?? null;
  const source = sourceLineId === null ? undefined : refs.sources?.get(sourceLineId);
  if (source && matches(source)) return source;
  const saved = (refs.saved ?? []).filter(matches);
  // One item may stand on the document with two factors (an older order line and a new one).
  return saved.find((unit) => (unit.sourceLineId ?? null) === sourceLineId) ?? saved[0];
}

function chosenUnit(line: UnitLine, item: ItemUnits, refs: UnitReferences): ChosenUnit | null {
  const main = { id: item.uomId, code: item.uomCode, decimals: item.uomDecimals };
  if (line.uomId === null) return { ...main, factor: MAIN_UNIT_FACTOR };
  const snapshot = snapshotOf(line, line.uomId, refs);
  if (snapshot) {
    return {
      id: snapshot.enteredUomId,
      code: snapshot.enteredUomCode,
      decimals: snapshot.enteredUomDecimals,
      factor: snapshot.uomFactor,
    };
  }
  if (line.uomId === item.uomId) return { ...main, factor: MAIN_UNIT_FACTOR };
  if (item.secondUom?.id === line.uomId && item.secondUomFactor !== null) {
    return { ...item.secondUom, factor: item.secondUomFactor };
  }
  return null;
}

function wrongUnit(path: string, item: ItemUnits): FieldIssue {
  const units = item.secondUom ? `${item.uomCode} or ${item.secondUom.code}` : item.uomCode;
  return {
    path: `${path}.uomId`,
    code: 'unit_not_of_item',
    message: `This unit is not a unit of ${item.code}. Choose ${units}.`,
  };
}

/** Why the quantity can't be stored exactly, or null. `mainQty` is the exact converted quantity. */
function quantityIssue(
  path: string,
  qty: string,
  mainQty: string,
  unit: ChosenUnit,
  item: ItemUnits,
): FieldIssue | null {
  if (usedDecimals(qty) > unit.decimals) {
    const message = decimalsMessage(unit.code, unit.decimals);
    return { path: `${path}.qty`, code: 'too_many_decimals', message };
  }
  const converted = `${qty.trim()} ${unit.code} is ${mainQty} ${item.uomCode}`;
  if (usedDecimals(mainQty) > item.uomDecimals) {
    const message = `${converted}, but ${decimalsMessage(item.uomCode, item.uomDecimals)}`;
    return { path: `${path}.qty`, code: 'too_many_decimals', message };
  }
  if ((mainQty.split('.')[0] ?? '').length > MAX_WHOLE_DIGITS) {
    const message = `${converted}, which is too large. Enter a smaller quantity.`;
    return { path: `${path}.qty`, code: 'quantity_too_large', message };
  }
  return null;
}

/**
 * Every line's stored quantities. A refused line (its issue is in `issues`, its index in
 * `refused`), or one whose item is unknown, gets its quantity as if entered in the main unit, only
 * so the caller can go on collecting the other errors of the form; it is never saved.
 */
export function resolveLineUnits(
  lines: readonly UnitLine[],
  refs: UnitReferences,
  pathOf: (index: number) => string = (index) => `lines.${String(index)}`,
): { units: LineUnitValues[]; issues: FieldIssue[]; refused: Set<number> } {
  const issues: FieldIssue[] = [];
  const refused = new Set<number>();
  const units = lines.map((line, index): LineUnitValues => {
    const enteredQty = toScale(line.qty, QTY_SCALE);
    const item = refs.items.get(line.itemId);
    const unit = item ? chosenUnit(line, item, refs) : null;
    if (item && unit) {
      const mainQty = toMainQty(line.qty, unit.factor);
      const issue = quantityIssue(pathOf(index), line.qty, mainQty, unit, item);
      if (!issue) {
        const qty = toScale(mainQty, QTY_SCALE);
        return { qty, enteredQty, enteredUomId: unit.id, uomFactor: unit.factor };
      }
      issues.push(issue);
    } else if (item) {
      issues.push(wrongUnit(pathOf(index), item));
    }
    refused.add(index);
    const enteredUomId = item?.uomId ?? '';
    return { qty: enteredQty, enteredQty, enteredUomId, uomFactor: MAIN_UNIT_FACTOR };
  });
  return { units, issues, refused };
}

// ---------- stored lines ----------

/** Only the stored quantity columns of a line, in a fixed order (insert, comparison, audit). */
export function lineUnitValuesOf(line: LineUnitValues): LineUnitValues {
  return {
    qty: line.qty,
    enteredQty: line.enteredQty,
    enteredUomId: line.enteredUomId,
    uomFactor: line.uomFactor,
  };
}

/** Contract `lineUnitSchema`: the unit a stored line was entered in. */
export function lineUnitRef(line: Omit<LineUnitRow, 'qty' | 'enteredQty'>) {
  return {
    enteredUom: {
      id: line.enteredUomId,
      code: line.enteredUomCode,
      decimals: line.enteredUomDecimals,
    },
    uomFactor: line.uomFactor,
  };
}

/** Contract `lineQuantitiesSchema`: a stored line's quantities and unit. */
export function lineQuantities(line: LineUnitRow) {
  return { qty: line.qty, enteredQty: line.enteredQty, ...lineUnitRef(line) };
}

/** The quantity of a printed line: as entered, in the unit its rate is per. */
export function printQuantity(line: LineUnitRow) {
  return {
    qty: line.enteredQty,
    uomCode: line.enteredUomCode,
    uomDecimals: line.enteredUomDecimals,
  };
}

/** The entered quantity in a short, stable text form for audit rows (`2.000 <uomId> x12.000`). */
export function lineUnitAudit(line: LineUnitValues): string {
  return `${line.enteredQty} ${line.enteredUomId} x${line.uomFactor}`;
}

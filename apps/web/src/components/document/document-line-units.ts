/**
 * The unit a purchase or sales line is entered in: the item's main unit (PCS) or its second one
 * (BOX of 12). Stock always stays in the main unit. The arithmetic is the shared one (`toMainQty`,
 * `convertRate`, `prefillUnit` in `@erp/shared` core/line-units.ts). Pure, unit-tested.
 *
 * In a form, `qty` is the quantity AS ENTERED and `uomId` its unit (`null` = the main unit). In an
 * API answer `qty` is in the MAIN unit: always fill a form with the helpers below, never by copying
 * an answer's `qty`.
 *
 * Which units a line offers, and with which factor, follows the API (`documents/line-units.ts`):
 * the line it comes from (PO line of a GRN …), else the lines saved on this document, else the item.
 * So a line keeps its own unit and factor even after the item changed.
 *
 * Changing the unit converts the rate only while it is a suggestion. `rateBasis` remembers the price
 * the rate was filled from and the unit that price is per; typing in the rate cell clears it, and
 * from then on the rate is never changed by the form. Converting from the basis, not from the rate
 * on screen, keeps switching there and back exact (100.00 per box → 8.33 per piece → 100.00).
 */
import {
  computeDiscountTotals,
  convertRate,
  prefillUnit,
  quantitySchema,
  toMainQty,
  type DiscountTotals,
  type Item,
  type lineUnitSchema,
  type UnitPrefill,
} from '@erp/shared';
import type { z } from 'zod';
import { formatQuantity } from './document-format';
import type { DocumentItemRef } from './document-items';

export const MAIN_UNIT_FACTOR = '1';

/** A unit a line can be entered in. */
export interface LineUnit {
  /** What the line sends: `null` for the item's main unit. */
  readonly uomId: string | null;
  readonly code: string;
  readonly decimals: number;
  /** Main units in one of this unit ("12.000"). */
  readonly uomFactor: string;
}

/** A price and the unit (as its factor) it is per. */
export interface RateBasis {
  readonly rate: string;
  readonly uomFactor: string;
}

/** The unit part of any answer line (saved, pending, returnable, billable). */
export type AnswerUnitLine = z.infer<typeof lineUnitSchema> & {
  readonly item: Pick<DocumentItemRef, 'id' | 'uomCode'>;
};

/** True when the line is in the item's main unit (unit codes are unique in a company). */
export function isInMainUnit(line: AnswerUnitLine): boolean {
  return line.enteredUom.code === line.item.uomCode;
}

// ---------- answers → form values ----------

/** Quantity and unit of a saved line, as entered. */
export function savedQuantityValues(line: AnswerUnitLine & { readonly enteredQty: string }): {
  qty: string;
  uomId: string | null;
} {
  return { qty: line.enteredQty, uomId: isInMainUnit(line) ? null : line.enteredUom.id };
}

/** Item, quantity, unit and price of a saved priced line, as entered (the rate is per that unit). */
export function savedPricedValues(
  line: AnswerUnitLine & {
    readonly enteredQty: string;
    readonly rate: string;
    readonly discountPct: string;
    readonly gstRate: number;
  },
) {
  return {
    itemId: line.item.id,
    ...savedQuantityValues(line),
    rate: line.rate,
    rateBasis: { rate: line.rate, uomFactor: line.uomFactor },
    discountPct: line.discountPct,
    gstRate: String(line.gstRate),
  };
}

/**
 * Quantity and unit of a line made from another document's line, of which `mainQty` (main unit) is
 * left: in that line's unit when exact in it, else in the main unit.
 */
export function prefillLineUnit(line: AnswerUnitLine, mainQty: string): UnitPrefill {
  if (isInMainUnit(line)) return { uomId: null, uomFactor: MAIN_UNIT_FACTOR, qty: mainQty };
  return prefillUnit({ mainQty, enteredUom: line.enteredUom, uomFactor: line.uomFactor });
}

/** A suggested rate for a line in the unit of `uomFactor`, from a price per another unit. */
export function prefillRateValues(
  basis: RateBasis,
  uomFactor: string,
): { rate: string; rateBasis: RateBasis } {
  return { rate: convertRate(basis.rate, basis.uomFactor, uomFactor), rateBasis: basis };
}

// ---------- the units a line offers ----------

/** A second unit already used for an item: on a source line, or on a line of this document. */
export interface KnownLineUnit {
  readonly itemId: string;
  /** The source line it is on, or (saved lines) the source line that line refers to. */
  readonly sourceLineId: string | null;
  readonly unit: LineUnit;
}

/** What `DocumentLinesEditor` needs to offer units (its `units` prop). */
export interface DocumentLineUnits<TLine> {
  /** Units of the lines this document's lines are made from (PO, GRN, challan … lines). */
  readonly sources?: readonly KnownLineUnit[];
  /** Units of the lines saved on the document being edited. */
  readonly saved?: readonly KnownLineUnit[];
  /** The source line a form line refers to; left out when lines have none. */
  readonly sourceLineId?: (line: TLine) => string | null;
}

/** The second units used on answer lines (lines in the main unit have nothing to remember). */
export function knownLineUnits<TLine extends AnswerUnitLine>(
  lines: readonly TLine[] | undefined,
  sourceLineId: (line: TLine) => string | null = () => null,
): KnownLineUnit[] {
  return (lines ?? [])
    .filter((line) => !isInMainUnit(line))
    .map((line) => ({
      itemId: line.item.id,
      sourceLineId: sourceLineId(line),
      unit: {
        uomId: line.enteredUom.id,
        code: line.enteredUom.code,
        decimals: line.enteredUom.decimals,
        uomFactor: line.uomFactor,
      },
    }));
}

/** The item's own second unit, or none. */
function secondUnitOf(record: Pick<Item, 'secondUom' | 'secondUomFactor'> | undefined): LineUnit[] {
  if (!record?.secondUom || !record.secondUomFactor) return [];
  const { id, code, decimals } = record.secondUom;
  return [{ uomId: id, code, decimals, uomFactor: record.secondUomFactor }];
}

/**
 * The units a line may be entered in, main unit first; one entry = no choice. When a unit is known
 * with several factors the API's order decides (see the file comment). Empty while the item is not
 * known.
 */
export function lineUnitChoices(
  item: DocumentItemRef | null,
  record: Pick<Item, 'secondUom' | 'secondUomFactor'> | undefined,
  known: Pick<DocumentLineUnits<never>, 'sources' | 'saved'> = {},
  sourceLineId: string | null = null,
): LineUnit[] {
  if (item === null) return [];
  const ofItem = (entry: KnownLineUnit) => entry.itemId === item.id;
  const ofSource = (entry: KnownLineUnit) => entry.sourceLineId === sourceLineId;
  const saved = (known.saved ?? []).filter(ofItem);
  const source = sourceLineId === null ? [] : (known.sources ?? []).filter(ofItem).filter(ofSource);
  const candidates = [
    ...[...source, ...saved.filter(ofSource), ...saved].map((entry) => entry.unit),
    ...secondUnitOf(record),
  ];
  const units: LineUnit[] = [
    {
      uomId: null,
      code: item.uomCode,
      decimals: item.uomDecimals,
      uomFactor: MAIN_UNIT_FACTOR,
    },
  ];
  for (const unit of candidates) {
    if (!units.some((entry) => entry.uomId === unit.uomId)) units.push(unit);
  }
  return units;
}

// ---------- shown next to a quantity ----------

/** A typed quantity in the main unit ("2" boxes of 12 → "24"); `null` while it is not valid. */
export function typedMainQty(qty: string, uomFactor: string): string | null {
  const parsed = quantitySchema.safeParse(qty);
  return parsed.success ? toMainQty(parsed.data, uomFactor) : null;
}

/** "= 24 PCS" for a quantity typed in another unit than the main one, else `null`. */
export function mainQuantityNote(
  qty: string,
  unit: LineUnit | undefined,
  item: DocumentItemRef | null,
): string | null {
  if (item === null || unit === undefined || unit.uomId === null) return null;
  const mainQty = typedMainQty(qty, unit.uomFactor);
  return mainQty === null ? null : `= ${formatQuantity(mainQty, item.uomDecimals)} ${item.uomCode}`;
}

/** Subtotal and discount of a saved document: entered quantity × rate, like its line amounts. */
export function savedDiscountTotals(
  lines: readonly {
    readonly enteredQty: string;
    readonly rate: string;
    readonly discountPct: string;
  }[],
): DiscountTotals {
  return computeDiscountTotals(
    lines.map(({ enteredQty, rate, discountPct }) => ({ qty: enteredQty, rate, discountPct })),
  );
}

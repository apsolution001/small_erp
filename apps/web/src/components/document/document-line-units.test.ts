/** Units of a document line: what it offers, how answers fill the form, what is shown next to it. */
import { describe, expect, it } from 'vitest';
import {
  isInMainUnit,
  knownLineUnits,
  lineUnitChoices,
  mainQuantityNote,
  prefillLineUnit,
  prefillRateValues,
  savedDiscountTotals,
  savedPricedValues,
  savedQuantityValues,
  typedMainQty,
  type KnownLineUnit,
  type LineUnit,
} from './document-line-units';
import {
  BOX,
  boxUnit,
  IN_BOXES,
  inMainUnit,
  NAIL,
  NAIL_ITEM,
  PIECE_UNIT,
  SCREW_ITEM,
  TWO_BOXES,
} from './line-unit-test-data';

const SOURCE_LINE = '6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a';
const OTHER_LINE = '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b';
const CASE_UNIT: LineUnit = {
  uomId: '8f9a0b1c-2d3e-4f4a-9b5c-6d7e8f9a0b1c',
  code: 'CASE',
  decimals: 0,
  uomFactor: '144.000',
};

const known = (
  unit: LineUnit,
  sourceLineId: string | null = null,
  itemId: string = NAIL.id,
): KnownLineUnit => ({ itemId, sourceLineId, unit });

describe('lineUnitChoices', () => {
  it('offers nothing while the item is not known', () => {
    expect(lineUnitChoices(null, NAIL_ITEM)).toEqual([]);
  });

  it('offers only the main unit without a second one, or while the item record is not read', () => {
    expect(lineUnitChoices(NAIL, SCREW_ITEM)).toEqual([PIECE_UNIT]);
    expect(lineUnitChoices(NAIL, undefined)).toEqual([PIECE_UNIT]);
  });

  it("offers the main unit first, then the item's second unit", () => {
    expect(lineUnitChoices(NAIL, NAIL_ITEM)).toEqual([PIECE_UNIT, boxUnit()]);
  });

  describe('one unit known with several factors', () => {
    // The item now has boxes of 12; earlier lines were made with other sizes.
    const sources = [known(boxUnit('10.000'), SOURCE_LINE)];
    const savedOther = known(boxUnit('8.000'), OTHER_LINE);
    const savedSame = known(boxUnit('9.000'), SOURCE_LINE);
    const factorOf = (units: LineUnit[]) => {
      expect(units.map((unit) => unit.code)).toEqual(['PCS', 'BOX']);
      return units[1]?.uomFactor;
    };

    it('takes the source line first', () => {
      const all = { sources, saved: [savedOther, savedSame] };
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, all, SOURCE_LINE))).toBe('10.000');
    });

    it('then the saved line with the same source line, then any saved line of the item', () => {
      const both = { saved: [savedOther, savedSame] };
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, both, SOURCE_LINE))).toBe('9.000');
      const other = { saved: [savedOther] };
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, other, SOURCE_LINE))).toBe('8.000');
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, other))).toBe('8.000');
    });

    it('and the item last, ignoring other source lines and other items', () => {
      const strangers = {
        sources: [known(boxUnit('10.000'), OTHER_LINE)],
        saved: [known(boxUnit('7.000'), SOURCE_LINE, SCREW_ITEM.id)],
      };
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, strangers, SOURCE_LINE))).toBe('12.000');
    });

    it('a line without a source line does not use the source lines', () => {
      expect(factorOf(lineUnitChoices(NAIL, NAIL_ITEM, { sources }))).toBe('12.000');
    });
  });

  it("keeps offering a line's old unit next to the item's new one", () => {
    const saved = [known(CASE_UNIT)];
    expect(lineUnitChoices(NAIL, NAIL_ITEM, { saved })).toEqual([PIECE_UNIT, CASE_UNIT, boxUnit()]);
    // Also when the item record can't be read.
    expect(lineUnitChoices(NAIL, undefined, { saved })).toEqual([PIECE_UNIT, CASE_UNIT]);
  });
});

describe('knownLineUnits', () => {
  it('remembers the second units with their source line, not the main unit', () => {
    const lines = [
      { ...TWO_BOXES, from: SOURCE_LINE },
      { ...inMainUnit(NAIL, '5.000'), from: OTHER_LINE },
    ];
    expect(knownLineUnits(lines, (line) => line.from)).toEqual([known(boxUnit(), SOURCE_LINE)]);
    expect(knownLineUnits(lines)).toEqual([known(boxUnit())]);
    expect(knownLineUnits(undefined)).toEqual([]);
  });
});

describe('saved lines as form values', () => {
  const PRICE = { rate: '120.00', discountPct: '5.00', gstRate: 18 };

  it('uses the entered quantity and unit; the main unit is null', () => {
    expect(isInMainUnit(TWO_BOXES)).toBe(false);
    expect(savedQuantityValues(TWO_BOXES)).toEqual({ qty: '2.000', uomId: BOX.id });
    expect(isInMainUnit(inMainUnit(NAIL, '5.000'))).toBe(true);
    expect(savedQuantityValues(inMainUnit(NAIL, '5.000'))).toEqual({ qty: '5.000', uomId: null });
  });

  it('keeps the rate per the entered unit and remembers which unit that is', () => {
    expect(savedPricedValues({ ...TWO_BOXES, ...PRICE })).toEqual({
      itemId: NAIL.id,
      qty: '2.000',
      uomId: BOX.id,
      rate: '120.00',
      rateBasis: { rate: '120.00', uomFactor: '12.000' },
      discountPct: '5.00',
      gstRate: '18',
    });
  });

  it('totals the discount on entered quantity × rate, not on pieces × rate per box', () => {
    const line = { ...TWO_BOXES, rate: '120.00', discountPct: '10.00' };
    expect(savedDiscountTotals([line])).toEqual({ subtotal: '240.00', discountTotal: '24.00' });
    const pieces = { ...inMainUnit(NAIL, '5.000'), rate: '10.00', discountPct: '0.00' };
    expect(savedDiscountTotals([line, pieces])).toEqual({
      subtotal: '290.00',
      discountTotal: '24.00',
    });
  });
});

describe('prefill from another document', () => {
  const boxLine = { item: NAIL, ...IN_BOXES };

  it('stays in boxes when what is left is whole boxes', () => {
    expect(prefillLineUnit(boxLine, '24.000')).toEqual({
      uomId: BOX.id,
      uomFactor: '12.000',
      qty: '2',
    });
  });

  it('goes to pieces for a part box, unless the unit allows decimals', () => {
    expect(prefillLineUnit(boxLine, '5.000')).toEqual({
      uomId: null,
      uomFactor: '1',
      qty: '5.000',
    });
    const halves = { ...boxLine, enteredUom: { ...boxLine.enteredUom, decimals: 1 } };
    expect(prefillLineUnit(halves, '18.000')).toMatchObject({ uomId: BOX.id, qty: '1.5' });
  });

  it('a line in the main unit stays in it', () => {
    expect(prefillLineUnit(inMainUnit(NAIL, '24.000'), '24.000')).toEqual({
      uomId: null,
      uomFactor: '1',
      qty: '24.000',
    });
  });

  it("converts the source rate to the line's unit and keeps the source as the basis", () => {
    const perBox = { rate: '100.00', uomFactor: '12.000' };
    expect(prefillRateValues(perBox, '12.000')).toEqual({ rate: '100.00', rateBasis: perBox });
    expect(prefillRateValues(perBox, '1')).toEqual({ rate: '8.33', rateBasis: perBox });
    const perPiece = { rate: '10.00', uomFactor: '1' };
    expect(prefillRateValues(perPiece, '12.000')).toEqual({ rate: '120.00', rateBasis: perPiece });
  });
});

describe('mainQuantityNote', () => {
  it('says what a quantity in the second unit is in the main unit', () => {
    expect(mainQuantityNote('2', boxUnit(), NAIL)).toBe('= 24 PCS');
    // Not a whole number of pieces: shown as it is, the server refuses it.
    expect(mainQuantityNote('0.125', boxUnit(), NAIL)).toBe('= 1.5 PCS');
  });

  it('says nothing in the main unit, for an unfinished quantity or an unknown unit or item', () => {
    expect(mainQuantityNote('2', PIECE_UNIT, NAIL)).toBeNull();
    for (const qty of ['', 'abc', '-2', '1.2345']) {
      expect(mainQuantityNote(qty, boxUnit(), NAIL)).toBeNull();
      expect(typedMainQty(qty, '12.000')).toBeNull();
    }
    expect(mainQuantityNote('2', undefined, NAIL)).toBeNull();
    expect(mainQuantityNote('2', boxUnit(), null)).toBeNull();
  });
});

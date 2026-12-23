/**
 * Pure rules of the unit a line is entered in (`line-units.ts`): where the factor comes from
 * (source line, saved line, item), the refusals, and the forms read back (answer, print, audit).
 * No database; the documents' own tests cover the same rules through the API.
 */
import { describe, expect, it } from 'vitest';
import {
  lineQuantities,
  lineUnitAudit,
  printQuantity,
  resolveLineUnits,
  type ItemUnits,
  type LineUnitRow,
  type SavedUnitLine,
  type UnitLine,
  type UnitReferences,
  type UnitSnapshot,
} from './line-units.js';

const CLIP: ItemUnits = {
  code: 'CLIP',
  uomId: 'nos',
  uomCode: 'NOS',
  uomDecimals: 0,
  secondUom: { id: 'box', code: 'BOX', decimals: 0 },
  secondUomFactor: '12.000',
};
const ROD: ItemUnits = {
  code: 'ROD',
  uomId: 'kg',
  uomCode: 'KG',
  uomDecimals: 3,
  secondUom: null,
  secondUomFactor: null,
};
/** Its second unit takes decimals although its main unit does not. */
const PIN: ItemUnits = {
  ...CLIP,
  code: 'PIN',
  secondUom: { id: 'case', code: 'CASE', decimals: 2 },
};
const items = new Map([
  ['clip', CLIP],
  ['rod', ROD],
  ['pin', PIN],
]);

const line = (values: Partial<UnitLine> = {}): UnitLine => ({
  itemId: 'clip',
  qty: '2',
  uomId: 'box',
  ...values,
});

/** A stored line of CLIP in boxes of `uomFactor`. */
const boxOf = (uomFactor: string, values: Partial<SavedUnitLine> = {}): SavedUnitLine => ({
  itemId: 'clip',
  enteredUomId: 'box',
  enteredUomCode: 'BOX',
  enteredUomDecimals: 0,
  uomFactor,
  ...values,
});

const resolve = (one: UnitLine, refs: Partial<UnitReferences> = {}) =>
  resolveLineUnits([one], { items, ...refs });

/** The stored quantity and factor of one accepted line. */
function stored(one: UnitLine, refs: Partial<UnitReferences> = {}) {
  const { units, issues, refused } = resolve(one, refs);
  expect(issues).toEqual([]);
  expect(refused.size).toBe(0);
  return units[0] && [units[0].qty, units[0].uomFactor];
}

describe('the factor of a line', () => {
  it('is 1 for the main unit, named or not, and the size of the second unit', () => {
    const inPieces = { qty: '2.000', enteredQty: '2.000', enteredUomId: 'nos', uomFactor: '1.000' };
    expect(resolve(line({ uomId: null })).units).toEqual([inPieces]);
    expect(resolve(line({ uomId: 'nos' })).units).toEqual([inPieces]);
    expect(resolve(line()).units).toEqual([
      { qty: '24.000', enteredQty: '2.000', enteredUomId: 'box', uomFactor: '12.000' },
    ]);
  });

  it('comes from the source line first, then the saved line, then the item', () => {
    const sources = new Map<string, UnitSnapshot>([['po-1', boxOf('6.000')]]);
    const saved = [boxOf('8.000', { sourceLineId: 'po-1' })];
    const linked = line({ sourceLineId: 'po-1' });
    expect(stored(linked, { sources, saved })).toEqual(['12.000', '6.000']);
    expect(stored(linked, { saved })).toEqual(['16.000', '8.000']);
    expect(stored(linked)).toEqual(['24.000', '12.000']);
  });

  it('skips a source line of another item or in another unit', () => {
    const sources = new Map<string, UnitSnapshot>([
      ['other-item', boxOf('6.000', { itemId: 'pin' })],
      ['in-pieces', boxOf('1.000', { enteredUomId: 'nos', enteredUomCode: 'NOS' })],
    ]);
    expect(stored(line({ sourceLineId: 'other-item' }), { sources })).toEqual(['24.000', '12.000']);
    expect(stored(line({ sourceLineId: 'in-pieces' }), { sources })).toEqual(['24.000', '12.000']);
    // The reverse: the source is in boxes, this line in pieces.
    const boxed = new Map<string, UnitSnapshot>([['in-boxes', boxOf('6.000')]]);
    expect(stored(line({ uomId: null, sourceLineId: 'in-boxes' }), { sources: boxed })).toEqual([
      '2.000',
      '1.000',
    ]);
  });

  it('with two sizes of one item on the document, takes the saved line of the same source', () => {
    const saved = [
      boxOf('6.000', { sourceLineId: 'so-1' }),
      boxOf('8.000', { sourceLineId: 'so-2' }),
      boxOf('10.000', { sourceLineId: null }),
    ];
    expect(stored(line({ sourceLineId: 'so-2' }), { saved })?.[1]).toBe('8.000');
    expect(stored(line(), { saved })?.[1]).toBe('10.000');
  });

  it('a unit the item no longer has stays allowed on a saved line and its followers', () => {
    const removed = new Map([['clip', { ...CLIP, secondUom: null, secondUomFactor: null }]]);
    expect(stored(line(), { items: removed, saved: [boxOf('12.000')] })?.[0]).toBe('24.000');
    const sources = new Map<string, UnitSnapshot>([['po-1', boxOf('12.000')]]);
    expect(stored(line({ sourceLineId: 'po-1' }), { items: removed, sources })?.[0]).toBe('24.000');
    expect(resolve(line(), { items: removed }).issues).toEqual([
      {
        path: 'lines.0.uomId',
        code: 'unit_not_of_item',
        message: 'This unit is not a unit of CLIP. Choose NOS.',
      },
    ]);
  });
});

describe('refused lines', () => {
  it('names the units to choose from; only the bad line is refused', () => {
    const { issues, refused, units } = resolveLineUnits(
      [line(), line({ uomId: 'kg' }), line({ itemId: 'rod' })],
      { items },
      (index) => `rows.${String(index + 1)}`,
    );
    expect(issues).toEqual([
      {
        path: 'rows.2.uomId',
        code: 'unit_not_of_item',
        message: 'This unit is not a unit of CLIP. Choose NOS or BOX.',
      },
      {
        path: 'rows.3.uomId',
        code: 'unit_not_of_item',
        message: 'This unit is not a unit of ROD. Choose KG.',
      },
    ]);
    expect([...refused]).toEqual([1, 2]);
    expect(units).toHaveLength(3);
    expect(units[0]?.qty).toBe('24.000');
  });

  it('too many decimals for the unit entered, or for the main unit once converted', () => {
    expect(resolve(line({ qty: '1.5' })).issues).toEqual([
      { path: 'lines.0.qty', code: 'too_many_decimals', message: 'BOX allows no decimals.' },
    ]);
    expect(resolve(line({ uomId: null, qty: '1.5' })).issues[0]?.message).toBe(
      'NOS allows no decimals.',
    );
    const cases = (qty: string) => line({ itemId: 'pin', uomId: 'case', qty });
    expect(resolve(cases('0.05')).issues).toEqual([
      {
        path: 'lines.0.qty',
        code: 'too_many_decimals',
        message: '0.05 CASE is 0.6 NOS, but NOS allows no decimals.',
      },
    ]);
    expect(stored(cases('0.25'))?.[0]).toBe('3.000');
    // Zeros after the point are not decimals.
    expect(stored(line({ qty: '2.000' }))?.[0]).toBe('24.000');
  });

  it('a quantity that no longer fits the column once converted', () => {
    expect(stored(line({ qty: '83333333333' }))?.[0]).toBe('999999999996.000');
    expect(resolve(line({ qty: '83333333334' })).issues).toEqual([
      {
        path: 'lines.0.qty',
        code: 'quantity_too_large',
        message:
          '83333333334 BOX is 1000000000008 NOS, which is too large. Enter a smaller quantity.',
      },
    ]);
  });

  it('an unknown item is refused without an issue of its own', () => {
    const { issues, refused } = resolve(line({ itemId: 'gone' }));
    expect(issues).toEqual([]);
    expect([...refused]).toEqual([0]);
  });
});

describe('a stored line read back', () => {
  const row: LineUnitRow = {
    qty: '24.000',
    enteredQty: '2.000',
    enteredUomId: 'box',
    enteredUomCode: 'BOX',
    enteredUomDecimals: 0,
    uomFactor: '12.000',
  };

  it('answers both quantities, prints the entered one and audits what was entered', () => {
    expect(lineQuantities(row)).toEqual({
      qty: '24.000',
      enteredQty: '2.000',
      enteredUom: { id: 'box', code: 'BOX', decimals: 0 },
      uomFactor: '12.000',
    });
    expect(printQuantity(row)).toEqual({ qty: '2.000', uomCode: 'BOX', uomDecimals: 0 });
    expect(lineUnitAudit(row)).toBe('2.000 box x12.000');
  });
});

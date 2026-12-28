import { describe, expect, it } from 'vitest';
import { convertRate, prefillUnit, remainingQty, toEnteredQty, toMainQty } from './line-units.js';

const BAD_NUMBERS = ['', '  ', 'abc', '-1', '1,5', '1e3', '.5', '1.', '1.2345'];

describe('toMainQty', () => {
  it('multiplies by the factor, without trailing zeros', () => {
    expect(toMainQty('2', '12')).toBe('24');
    expect(toMainQty('2.000', '12.000')).toBe('24');
    expect(toMainQty(' 5 ', '1')).toBe('5');
    expect(toMainQty('0.5', '12')).toBe('6');
    expect(toMainQty('3', '12.5')).toBe('37.5');
    expect(toMainQty('0', '12')).toBe('0');
  });

  it('is exact: never rounded, never through a floating-point number', () => {
    expect(toMainQty('0.05', '12')).toBe('0.6');
    // 1.1 × 1.1 is 1.2100000000000002 in floating point.
    expect(toMainQty('1.1', '1.1')).toBe('1.21');
    expect(toMainQty('0.001', '0.001')).toBe('0.000001');
    expect(toMainQty('999999999999.999', '999999999999.999')).toBe(
      '999999999999998000000000.000001',
    );
  });

  it('refuses text that is not a number with up to 3 decimals, and a factor of 0', () => {
    for (const bad of BAD_NUMBERS) {
      expect(() => toMainQty(bad, '12'), `quantity "${bad}"`).toThrow('Not a number');
      expect(() => toMainQty('2', bad), `factor "${bad}"`).toThrow('Not a number');
    }
    expect(() => toMainQty('2', '0')).toThrow('above 0');
    expect(() => toMainQty('2', '0.000')).toThrow('above 0');
  });
});

describe('toEnteredQty', () => {
  it('divides by the factor when the result is exact in the unit', () => {
    expect(toEnteredQty('24', '12', 0)).toBe('2');
    expect(toEnteredQty('24.000', '12.000', 0)).toBe('2');
    expect(toEnteredQty('0', '12', 0)).toBe('0');
    expect(toEnteredQty('6', '12', 1)).toBe('0.5');
    expect(toEnteredQty('31.25', '12.5', 1)).toBe('2.5');
    expect(toEnteredQty('7.125', '1', 3)).toBe('7.125');
  });

  it('is null when it does not fit the decimals of the unit', () => {
    expect(toEnteredQty('5', '12', 0)).toBeNull();
    expect(toEnteredQty('6', '12', 0)).toBeNull();
    expect(toEnteredQty('31.25', '12.5', 0)).toBeNull();
    // 0.41666…: no number of decimals is enough.
    expect(toEnteredQty('5', '12', 3)).toBeNull();
  });

  it('undoes toMainQty', () => {
    for (const [qty, factor] of [
      ['7', '12'],
      ['0.5', '12.5'],
      ['999999999', '144'],
    ] as const) {
      expect(toEnteredQty(toMainQty(qty, factor), factor, 3)).toBe(qty);
    }
  });

  it('refuses bad input', () => {
    for (const bad of BAD_NUMBERS) {
      expect(() => toEnteredQty(bad, '12', 0), `"${bad}"`).toThrow('Not a number');
    }
    expect(() => toEnteredQty('24', '0', 0)).toThrow('above 0');
  });
});

describe('remainingQty', () => {
  it('takes the used part off, as text with 3 decimals', () => {
    expect(remainingQty('100.000', '40.000')).toBe('60.000');
    expect(remainingQty('100', '40')).toBe('60.000');
    expect(remainingQty('24.000', '0.000')).toBe('24.000');
  });

  it('is null when nothing is left: used exactly, or more than the total', () => {
    expect(remainingQty('24.000', '24.000')).toBeNull();
    expect(remainingQty('24', '24.000')).toBeNull();
    expect(remainingQty('0', '0')).toBeNull();
    expect(remainingQty('24.000', '24.001')).toBeNull();
    expect(remainingQty('24.000', '30.000')).toBeNull();
  });

  it('is exact to the third decimal, never through a floating-point number', () => {
    expect(remainingQty('2.500', '2.499')).toBe('0.001');
    expect(remainingQty('1', '0.95')).toBe('0.050');
    expect(remainingQty('0.3', '0.1')).toBe('0.200');
    // As a floating-point number the total has no room for a third decimal.
    expect(remainingQty('99999999999999.999', '0.001')).toBe('99999999999999.998');
  });

  it('refuses bad input', () => {
    for (const bad of BAD_NUMBERS) {
      expect(() => remainingQty(bad, '1'), `total "${bad}"`).toThrow('Not a number');
      expect(() => remainingQty('1', bad), `used "${bad}"`).toThrow('Not a number');
    }
  });
});

describe('convertRate', () => {
  it('converts a rate from one unit to another', () => {
    expect(convertRate('120.00', '12', '1')).toBe('10.00');
    expect(convertRate('10', '1.000', '12.000')).toBe('120.00');
    expect(convertRate('120.00', '12', '10')).toBe('100.00');
    expect(convertRate('0', '12', '1')).toBe('0.00');
  });

  it('rounds half-up to the paisa', () => {
    expect(convertRate('100.00', '12', '1')).toBe('8.33');
    expect(convertRate('200.00', '12', '1')).toBe('16.67');
    // 0.06 / 12 is exactly half a paisa.
    expect(convertRate('0.06', '12', '1')).toBe('0.01');
    expect(convertRate('0.05', '12', '1')).toBe('0.00');
  });

  it('returns the rate untouched when both units hold the same', () => {
    expect(convertRate('120.5', '12', '12.000')).toBe('120.5');
  });

  it('refuses bad input', () => {
    expect(() => convertRate('ten', '12', '1')).toThrow('Not a number');
    expect(() => convertRate('10', '0', '1')).toThrow('above 0');
    expect(() => convertRate('10', '1', '0')).toThrow('above 0');
  });
});

describe('prefillUnit', () => {
  const inBoxes = { enteredUom: { id: 'box', decimals: 0 }, uomFactor: '12.000' };

  it("uses the source line's unit when what is left is whole in it", () => {
    expect(prefillUnit({ ...inBoxes, mainQty: '24.000' })).toEqual({
      uomId: 'box',
      uomFactor: '12.000',
      qty: '2',
    });
  });

  it('else the main unit', () => {
    expect(prefillUnit({ ...inBoxes, mainQty: '5.000' })).toEqual({
      uomId: null,
      uomFactor: '1',
      qty: '5.000',
    });
  });
});

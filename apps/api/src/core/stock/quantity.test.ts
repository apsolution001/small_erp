import { describe, expect, it } from 'vitest';
import {
  isValidQuantity,
  milliToDisplay,
  milliToNumeric,
  numericToMilli,
  quantityToMilli,
} from './quantity.js';

describe('stock quantities (decimal-safe)', () => {
  it('accepts positive decimals with up to 3 decimals and 12 integer digits', () => {
    for (const ok of ['1', '0.001', '12.5', '4.000', '999999999999.999', '007']) {
      expect(isValidQuantity(ok)).toBe(true);
    }
  });

  it('rejects zero, negatives, more than 3 decimals, floats and junk', () => {
    for (const bad of ['0', '0.000', '-1', '1.2345', '1e3', ' 1', '1.', '.5', '', 'abc']) {
      expect(isValidQuantity(bad)).toBe(false);
    }
    expect(isValidQuantity(1.5)).toBe(false);
    expect(isValidQuantity('1000000000000')).toBe(false);
    expect(() => quantityToMilli('0')).toThrow();
  });

  it('converts exactly, with no float drift', () => {
    expect(quantityToMilli('0.1') + quantityToMilli('0.2')).toBe(quantityToMilli('0.3'));
    expect(quantityToMilli('12.345')).toBe(12345n);
    expect(numericToMilli('-1.5')).toBe(-1500n);
    expect(numericToMilli('4.000')).toBe(4000n);
    expect(milliToNumeric(12345n)).toBe('12.345');
    expect(milliToNumeric(-5n)).toBe('-0.005');
    expect(milliToNumeric(0n)).toBe('0.000');
    expect(milliToNumeric(999999999999999n)).toBe('999999999999.999');
  });

  it('shows quantities without trailing zeros', () => {
    expect(milliToDisplay(4000n)).toBe('4');
    expect(milliToDisplay(4500n)).toBe('4.5');
    expect(milliToDisplay(10000n)).toBe('10');
    expect(milliToDisplay(0n)).toBe('0');
    expect(milliToDisplay(1n)).toBe('0.001');
  });
});

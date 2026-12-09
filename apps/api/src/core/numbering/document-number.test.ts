import { describe, expect, it } from 'vitest';
import { formatDocumentNumber, parseIsoDate, periodOf } from './document-number.js';

describe('periodOf (MMYY of the document date)', () => {
  it('takes month and 2-digit year', () => {
    expect(periodOf('2026-12-09')).toBe('1226');
    expect(periodOf('2026-11-30')).toBe('1126');
    expect(periodOf('2030-01-01')).toBe('0130');
    expect(periodOf('2100-05-15')).toBe('0500');
  });

  it('rejects anything that is not a real YYYY-MM-DD date', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '26-12-09', '2026-12-9', '']) {
      expect(() => periodOf(bad)).toThrow(/Invalid document date/);
    }
  });

  it('accepts 29 February only in a leap year', () => {
    expect(parseIsoDate('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseIsoDate('2026-02-29')).toBeNull();
  });
});

describe('formatDocumentNumber', () => {
  it('builds PPP-MMYY-NNNN with a 4-digit series from 0000 to 9999', () => {
    expect(formatDocumentNumber('INV', '1226', 0)).toBe('INV-1226-0000');
    expect(formatDocumentNumber('GRN', '0127', 42)).toBe('GRN-0127-0042');
    expect(formatDocumentNumber('DCH', '1226', 9999)).toBe('DCH-1226-9999');
  });

  it('never builds a number outside the fixed format', () => {
    expect(() => formatDocumentNumber('INV', '1226', 10000)).toThrow();
    expect(() => formatDocumentNumber('INV', '1226', -1)).toThrow();
    expect(() => formatDocumentNumber('INV', '1226', 1.5)).toThrow();
    expect(() => formatDocumentNumber('inv', '1226', 1)).toThrow();
    expect(() => formatDocumentNumber('INVO', '1226', 1)).toThrow();
    expect(() => formatDocumentNumber('INV', '1326', 1)).toThrow();
  });
});

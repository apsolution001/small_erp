import { describe, expect, it } from 'vitest';
import { computeDiscountTotals, computeGstDocument, computeGstLine, taxModeFor } from './gst.js';

describe('taxModeFor', () => {
  it('is INTRA only when both states are equal', () => {
    expect(taxModeFor('24', '24')).toBe('INTRA');
    expect(taxModeFor('24', '27')).toBe('INTER');
    expect(taxModeFor(null, '24')).toBe('INTER');
  });
});

describe('computeGstLine', () => {
  it('splits 18% GST into CGST + SGST within the state', () => {
    // 10 × 100.00 = 1000.00, 18% = 180.00 → 90 + 90
    expect(
      computeGstLine({ qty: '10', rate: '100', discountPct: '0', gstRate: 18 }, 'INTRA'),
    ).toEqual({
      taxableAmount: '1000.00',
      cgstAmount: '90.00',
      sgstAmount: '90.00',
      igstAmount: '0.00',
      lineTotal: '1180.00',
    });
  });

  it('charges IGST across states', () => {
    expect(
      computeGstLine({ qty: '10', rate: '100', discountPct: '0', gstRate: '18' }, 'INTER'),
    ).toMatchObject({
      cgstAmount: '0.00',
      igstAmount: '180.00',
      lineTotal: '1180.00',
    });
  });

  it('applies the discount before tax and rounds half-up to the paisa', () => {
    // 2.5 × 33.33 = 83.325 → 83.33; 5% off = 4.1665 → 4.17; taxable 79.16; 12% = 9.4992 → 9.50
    const line = computeGstLine(
      { qty: '2.5', rate: '33.33', discountPct: '5', gstRate: 12 },
      'INTER',
    );
    expect(line).toEqual({
      taxableAmount: '79.16',
      cgstAmount: '0.00',
      sgstAmount: '0.00',
      igstAmount: '9.50',
      lineTotal: '88.66',
    });
  });

  it('keeps CGST + SGST equal to the tax even when the tax has an odd paisa', () => {
    // 1 × 0.05 at 18% = 0.009 → 0.01 tax; CGST 0.01 (half rounded up), SGST 0.00
    const line = computeGstLine({ qty: '1', rate: '0.05', discountPct: '0', gstRate: 18 }, 'INTRA');
    expect(Number(line.cgstAmount) + Number(line.sgstAmount)).toBeCloseTo(0.01, 10);
  });

  it('handles 0% GST and large amounts without float drift', () => {
    expect(
      computeGstLine(
        { qty: '999999.999', rate: '99999.99', discountPct: '0', gstRate: 0 },
        'INTRA',
      ),
    ).toMatchObject({ taxableAmount: '99999989900.00', lineTotal: '99999989900.00' });
  });

  it('rejects malformed numbers', () => {
    expect(() =>
      computeGstLine({ qty: '1.2345', rate: '1', discountPct: '0', gstRate: 5 }, 'INTRA'),
    ).toThrow();
    expect(() =>
      computeGstLine({ qty: '-1', rate: '1', discountPct: '0', gstRate: 5 }, 'INTRA'),
    ).toThrow();
  });
});

describe('computeGstDocument', () => {
  it('totals are the sums of the rounded line amounts', () => {
    const { lines, totals } = computeGstDocument(
      [
        { qty: '3', rate: '10.01', discountPct: '0', gstRate: 5 },
        { qty: '1', rate: '0.05', discountPct: '0', gstRate: 18 },
      ],
      'INTRA',
    );
    expect(lines).toHaveLength(2);
    const sum = (key: 'taxableAmount' | 'cgstAmount' | 'sgstAmount') =>
      lines.reduce((acc, l) => acc + Math.round(Number(l[key]) * 100), 0) / 100;
    expect(Number(totals.taxableTotal)).toBe(sum('taxableAmount'));
    expect(Number(totals.cgstTotal)).toBe(sum('cgstAmount'));
    expect(Number(totals.sgstTotal)).toBe(sum('sgstAmount'));
    expect(totals.grandTotal).toBe('31.59');
  });
});

describe('computeDiscountTotals', () => {
  it('adds up the discount of every line', () => {
    // 1000.00 at 10% = 100.00 and 500.00 at 0% = 0.00
    expect(
      computeDiscountTotals([
        { qty: '10', rate: '100', discountPct: '10' },
        { qty: '5', rate: '100', discountPct: '0' },
      ]),
    ).toEqual({ subtotal: '1500.00', discountTotal: '100.00' });
  });

  it('always agrees with the taxable total, also when lines are rounded', () => {
    const line = { qty: '2.5', rate: '33.33', discountPct: '5', gstRate: 12 };
    const { totals } = computeGstDocument([line, line, line], 'INTER');
    // Per line 83.33 − 4.17 = 79.16
    expect(computeDiscountTotals([line, line, line])).toEqual({
      subtotal: '249.99',
      discountTotal: '12.51',
    });
    expect(totals.taxableTotal).toBe('237.48');
  });

  it('is zero without lines', () => {
    expect(computeDiscountTotals([])).toEqual({ subtotal: '0.00', discountTotal: '0.00' });
  });
});

/**
 * GST on the subscription (owner 2026-12-29: always 18% on top of the plan price). Every expected
 * amount is worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  addSubscriptionGst,
  SUBSCRIPTION_GST_RATE,
  splitSubscriptionGst,
  type SubscriptionGstAmounts,
} from './subscription-gst.js';

const GUJARAT = '24';
const MAHARASHTRA = '27';

function amounts(
  taxableAmount: string,
  [cgstAmount, sgstAmount, igstAmount]: [string, string, string],
  gstAmount: string,
  totalAmount: string,
): SubscriptionGstAmounts {
  return { taxableAmount, cgstAmount, sgstAmount, igstAmount, gstAmount, totalAmount };
}

const paise = (value: string): number => Math.round(Number(value) * 100);
const money = (value: number): string => (value / 100).toFixed(2);

/** Every identity an invoice must keep, in whole paise. */
function expectAddsUp(result: SubscriptionGstAmounts, total: string): void {
  expect(result.totalAmount).toBe(total);
  expect(paise(result.taxableAmount) + paise(result.gstAmount)).toBe(paise(total));
  expect(paise(result.cgstAmount) + paise(result.sgstAmount) + paise(result.igstAmount)).toBe(
    paise(result.gstAmount),
  );
}

describe('positive cases', () => {
  it('uses the rate of 18 percent', () => {
    expect(SUBSCRIPTION_GST_RATE).toBe(18);
  });

  it('adds CGST and SGST of 18.00 each to 200.00 inside the same state', () => {
    expect(addSubscriptionGst('200.00', GUJARAT, GUJARAT)).toEqual(
      amounts('200.00', ['18.00', '18.00', '0.00'], '36.00', '236.00'),
    );
  });

  it('adds IGST of 36.00 to 200.00 for another state', () => {
    expect(addSubscriptionGst('200.00', GUJARAT, MAHARASHTRA)).toEqual(
      amounts('200.00', ['0.00', '0.00', '36.00'], '36.00', '236.00'),
    );
  });

  it('splits a paid 236.00 back into 200.00 plus CGST and SGST', () => {
    expect(splitSubscriptionGst('236.00', GUJARAT, GUJARAT)).toEqual(
      amounts('200.00', ['18.00', '18.00', '0.00'], '36.00', '236.00'),
    );
  });

  it('splits a paid 236.00 back into 200.00 plus IGST for another state', () => {
    expect(splitSubscriptionGst('236.00', GUJARAT, MAHARASHTRA)).toEqual(
      amounts('200.00', ['0.00', '0.00', '36.00'], '36.00', '236.00'),
    );
  });
});

describe('negative cases', () => {
  it.each(['', 'abc', '1,000.00', '12.345'])('refuses to price or split the amount %j', (value) => {
    expect(() => addSubscriptionGst(value, GUJARAT, GUJARAT)).toThrow();
    expect(() => splitSubscriptionGst(value, GUJARAT, GUJARAT)).toThrow();
  });

  it('refuses to add GST to a negative price', () => {
    expect(() => addSubscriptionGst('-200.00', GUJARAT, GUJARAT)).toThrow();
  });
});

describe('edge cases', () => {
  it('treats an unknown customer state as the own state of the seller', () => {
    expect(addSubscriptionGst('200.00', GUJARAT, null)).toEqual(
      amounts('200.00', ['18.00', '18.00', '0.00'], '36.00', '236.00'),
    );
    expect(splitSubscriptionGst('236.00', GUJARAT, null).igstAmount).toBe('0.00');
    expect(splitSubscriptionGst('236.00', GUJARAT, null).cgstAmount).toBe('18.00');
  });

  it('gives the odd paisa of the added tax to CGST', () => {
    // 18% of 100.25 = 18.045, half-up 18.05 = 9.03 + 9.02.
    expect(addSubscriptionGst('100.25', GUJARAT, GUJARAT)).toEqual(
      amounts('100.25', ['9.03', '9.02', '0.00'], '18.05', '118.30'),
    );
  });

  it('gives the odd paisa of the contained tax to CGST', () => {
    // 100.00 / 1.18 = 84.745…, so 84.75 and tax 15.25 = 7.63 + 7.62.
    expect(splitSubscriptionGst('100.00', GUJARAT, GUJARAT)).toEqual(
      amounts('84.75', ['7.63', '7.62', '0.00'], '15.25', '100.00'),
    );
    expect(splitSubscriptionGst('100.00', GUJARAT, MAHARASHTRA).igstAmount).toBe('15.25');
  });

  it('handles the smallest amounts without losing a paisa', () => {
    expect(splitSubscriptionGst('0.00', GUJARAT, GUJARAT)).toEqual(
      amounts('0.00', ['0.00', '0.00', '0.00'], '0.00', '0.00'),
    );
    expect(splitSubscriptionGst('0.01', GUJARAT, GUJARAT)).toEqual(
      amounts('0.01', ['0.00', '0.00', '0.00'], '0.00', '0.01'),
    );
    expect(splitSubscriptionGst('0.04', GUJARAT, GUJARAT)).toEqual(
      amounts('0.03', ['0.01', '0.00', '0.00'], '0.01', '0.04'),
    );
  });

  it('splits a very large payment exactly', () => {
    expect(splitSubscriptionGst('118000000.00', GUJARAT, MAHARASHTRA)).toEqual(
      amounts('100000000.00', ['0.00', '0.00', '18000000.00'], '18000000.00', '118000000.00'),
    );
  });

  it.each([
    ['the same state', GUJARAT],
    ['another state', MAHARASHTRA],
  ])('always adds up to the paid total for every paisa up to 50.00 in %s', (_label, state) => {
    for (let total = 0; total <= 5000; total += 1) {
      expectAddsUp(splitSubscriptionGst(money(total), GUJARAT, state), money(total));
    }
  });

  it.each(['1.00', '200.00', '999.00', '2400.00', '123456.00'])(
    'splitting the priced total of %s gives the same amounts back',
    (price) => {
      for (const state of [GUJARAT, MAHARASHTRA]) {
        const priced = addSubscriptionGst(price, GUJARAT, state);
        expect(splitSubscriptionGst(priced.totalAmount, GUJARAT, state)).toEqual(priced);
      }
    },
  );
});

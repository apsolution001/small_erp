/** The prices on the website, against the owner's price list. */
import { describe, expect, it } from 'vitest';
import { PRICES, rupees } from './pricing';

describe('website prices', () => {
  it('are the prices of the app, with 18% GST in the total', () => {
    expect(PRICES.slice(0, 7).map((row) => row.monthly.price)).toEqual([
      200, 250, 350, 400, 400, 450, 500,
    ]);
    expect(PRICES[0]?.monthly.total).toBe('236.00');
    expect(PRICES[0]?.yearly).toEqual({ price: 2400, total: '2832.00' });
  });

  it('are written the Indian way', () => {
    expect(rupees(123456)).toBe('₹1,23,456');
    expect(rupees('236.00')).toBe('₹236');
    expect(rupees('531.5')).toBe('₹531.50');
  });
});

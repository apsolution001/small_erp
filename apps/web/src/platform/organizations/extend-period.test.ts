/**
 * The "Extend" dialog's base day (owner 2026-12-16): a running period counts "+ N days" from its
 * last day; one that already ended (expired, never paid) from today, so the quick choices always
 * give a day after today, which the API requires.
 */
import { describe, expect, it } from 'vitest';
import { extendBase, extendedUntil } from './extend-period';

describe('extendBase', () => {
  it('counts from the last day while the period runs (the last day itself included)', () => {
    expect(extendBase('2027-01-31', '2027-01-10')).toEqual({ ended: false, from: '2027-01-31' });
    expect(extendBase('2027-01-31', '2027-01-31')).toEqual({ ended: false, from: '2027-01-31' });
  });

  it('counts from today once the period has ended', () => {
    expect(extendBase('2027-01-31', '2027-02-01')).toEqual({ ended: true, from: '2027-02-01' });
    expect(extendBase('2026-11-30', '2027-02-10')).toEqual({ ended: true, from: '2027-02-10' });
  });
});

describe('extendedUntil', () => {
  it('adds the days to the base day, across month ends', () => {
    expect(extendedUntil(extendBase('2027-01-31', '2027-01-10'), 7)).toBe('2027-02-07');
    expect(extendedUntil(extendBase('2027-01-31', '2027-02-25'), 7)).toBe('2027-03-04');
  });

  it('after expiry every quick choice is after today', () => {
    const today = '2027-02-25';
    const base = extendBase('2027-01-31', today);
    for (const days of [7, 14, 30]) {
      expect(extendedUntil(base, days) > today, String(days)).toBe(true);
    }
  });
});

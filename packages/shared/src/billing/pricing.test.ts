import { describe, expect, it } from 'vitest';
import { MAX_SEATS, monthlyPrice, periodPrice, planName } from './pricing.js';

describe('monthlyPrice', () => {
  it.each([
    [1, 200],
    [2, 250],
    [3, 350],
    [4, 400],
    [5, 400],
    [6, 450],
    [7, 500],
    [10, 650],
  ])('%i seat(s) cost Rs %i a month', (seats, price) => {
    expect(monthlyPrice(seats)).toBe(price);
  });

  it('refuses 0, negative, fractional and above MAX_SEATS', () => {
    for (const seats of [0, -1, 1.5, Number.NaN, MAX_SEATS + 1]) {
      expect(() => monthlyPrice(seats)).toThrow(/Seats must be/);
    }
    expect(monthlyPrice(MAX_SEATS)).toBe(400 + (MAX_SEATS - 5) * 50);
  });
});

describe('periodPrice', () => {
  it('is months x monthly, yearly without discount', () => {
    expect(periodPrice(5, 1)).toBe(400);
    expect(periodPrice(5, 12)).toBe(4800);
    expect(periodPrice(1, 3)).toBe(600);
  });

  it('refuses 0 or 13 months', () => {
    expect(() => periodPrice(1, 0)).toThrow(/Months/);
    expect(() => periodPrice(1, 13)).toThrow(/Months/);
  });
});

describe('planName', () => {
  it('names the plans by seats', () => {
    expect(planName(1)).toBe('Solo');
    expect(planName(2)).toBe('Team');
    expect(planName(3)).toBe('Team');
    expect(planName(4)).toBe('Business');
    expect(planName(5)).toBe('Business');
    expect(planName(7)).toBe('Business + 2');
  });
});

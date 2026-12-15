import { describe, expect, it } from 'vitest';
import { addDaysIso, daysInclusive, indiaToday, isoDateParts } from './billing-dates.js';

describe('indiaToday', () => {
  it('turns over to the next India date at 18:30 UTC', () => {
    expect(indiaToday(new Date('2027-01-31T18:29:59.999Z'))).toBe('2027-01-31');
    expect(indiaToday(new Date('2027-01-31T18:30:00.000Z'))).toBe('2027-02-01');
    expect(indiaToday(new Date('2027-12-31T18:30:00.000Z'))).toBe('2028-01-01');
    expect(indiaToday(new Date('2027-01-31T00:00:00.000Z'))).toBe('2027-01-31');
  });

  it('refuses an invalid instant', () => {
    expect(() => indiaToday(new Date('nonsense'))).toThrow(/Invalid date/);
  });
});

describe('date helpers', () => {
  it('adds days across month, year and leap day', () => {
    expect(addDaysIso('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysIso('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDaysIso('2027-01-01', -1)).toBe('2026-12-31');
    expect(() => addDaysIso('2027-01-01', 1.5)).toThrow();
  });

  it('counts days with both ends included', () => {
    expect(daysInclusive('2027-01-01', '2027-01-01')).toBe(1);
    expect(daysInclusive('2028-02-01', '2028-02-29')).toBe(29);
    expect(daysInclusive('2027-01-01', '2027-12-31')).toBe(365);
  });

  it('refuses dates that do not exist', () => {
    expect(() => isoDateParts('2027-02-29')).toThrow(/Invalid date/);
    expect(() => isoDateParts('2027-13-01')).toThrow(/Invalid date/);
    expect(() => isoDateParts('27-01-01')).toThrow(/Invalid date/);
    expect(isoDateParts('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
  });
});

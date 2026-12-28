/** "Today" is the calendar day in India, whatever the time zone of the server is. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayInIndia } from './india-date.js';

describe('todayInIndia', () => {
  const serverZone = process.env.TZ;

  afterEach(() => {
    if (serverZone === undefined) delete process.env.TZ;
    else process.env.TZ = serverZone;
    vi.useRealTimers();
  });

  it.each([
    ['UTC', 0],
    ['America/Los_Angeles', 480],
    ['Pacific/Auckland', -780],
    ['Asia/Kolkata', -330],
  ])('changes at midnight in India on a server in %s', (zone, offset) => {
    process.env.TZ = zone;
    // The server really is in that zone (a guard: without it every case would test the same).
    expect(new Date('2026-12-15T12:00:00Z').getTimezoneOffset()).toBe(offset);
    expect(todayInIndia(new Date('2026-12-15T18:29:59.999Z'))).toBe('2026-12-15');
    expect(todayInIndia(new Date('2026-12-15T18:30:00.000Z'))).toBe('2026-12-16');
  });

  it('crosses a month and a year, with two-digit months and days', () => {
    expect(todayInIndia(new Date('2026-12-31T18:29:59.999Z'))).toBe('2026-12-31');
    expect(todayInIndia(new Date('2026-12-31T18:30:00.000Z'))).toBe('2027-01-01');
    expect(todayInIndia(new Date('2028-02-28T18:30:00.000Z'))).toBe('2028-02-29');
  });

  it('reads the clock on every call', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T06:00:00Z') });
    expect(todayInIndia()).toBe('2026-06-10');
    vi.setSystemTime(new Date('2026-06-10T18:30:00Z'));
    expect(todayInIndia()).toBe('2026-06-11');
  });
});

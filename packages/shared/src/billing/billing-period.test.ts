import { describe, expect, it } from 'vitest';
import { nextPeriod, proRataExtraSeats, renewalPeriod } from './billing-period.js';

describe('nextPeriod', () => {
  it('runs from the anchor date to the day before the next one', () => {
    expect(nextPeriod({ anchorDay: 15, from: '2027-01-15' })).toEqual({
      from: '2027-01-15',
      to: '2027-02-14',
    });
    expect(nextPeriod({ anchorDay: 15, from: '2027-12-15' })).toEqual({
      from: '2027-12-15',
      to: '2028-01-14',
    });
  });

  it('anchor 31 falls on the month end and goes back to 31 (no drift)', () => {
    expect(nextPeriod({ anchorDay: 31, from: '2027-01-31' })).toEqual({
      from: '2027-01-31',
      to: '2027-02-27',
    });
    expect(nextPeriod({ anchorDay: 31, from: '2027-02-28' })).toEqual({
      from: '2027-02-28',
      to: '2027-03-30',
    });
    expect(nextPeriod({ anchorDay: 31, from: '2027-03-31' })).toEqual({
      from: '2027-03-31',
      to: '2027-04-29',
    });
    expect(nextPeriod({ anchorDay: 31, from: '2027-04-30' })).toEqual({
      from: '2027-04-30',
      to: '2027-05-30',
    });
  });

  it('anchor 29 / 30 in February (normal and leap year)', () => {
    expect(nextPeriod({ anchorDay: 29, from: '2027-01-29' }).to).toBe('2027-02-27');
    expect(nextPeriod({ anchorDay: 30, from: '2027-01-30' }).to).toBe('2027-02-27');
    expect(nextPeriod({ anchorDay: 29, from: '2028-01-29' }).to).toBe('2028-02-28');
    expect(nextPeriod({ anchorDay: 31, from: '2028-01-31' }).to).toBe('2028-02-28');
    expect(nextPeriod({ anchorDay: 29, from: '2028-02-29' }).to).toBe('2028-03-28');
    expect(nextPeriod({ anchorDay: 30, from: '2027-02-28' }).to).toBe('2027-03-29');
  });

  it('covers 12 months for a yearly payment', () => {
    expect(nextPeriod({ anchorDay: 31, from: '2027-01-31', months: 12 })).toEqual({
      from: '2027-01-31',
      to: '2028-01-30',
    });
    expect(nextPeriod({ anchorDay: 1, from: '2027-01-01', months: 12 }).to).toBe('2027-12-31');
    expect(nextPeriod({ anchorDay: 29, from: '2028-02-29', months: 12 }).to).toBe('2029-02-27');
  });

  it('refuses a bad anchor or months', () => {
    expect(() => nextPeriod({ anchorDay: 0, from: '2027-01-01' })).toThrow(/anchor/);
    expect(() => nextPeriod({ anchorDay: 32, from: '2027-01-01' })).toThrow(/anchor/);
    expect(() => nextPeriod({ anchorDay: 1, from: '2027-01-01', months: 0 })).toThrow(/Months/);
    expect(() => nextPeriod({ anchorDay: 1, from: '2027-01-01', months: 13 })).toThrow(/Months/);
  });
});

describe('renewalPeriod', () => {
  it('first payment (never paid) starts on the received date, a new anchor', () => {
    expect(
      renewalPeriod({ receivedOn: '2027-01-10', paidUntil: null, billingAnchorDay: null }),
    ).toEqual({
      anchorDay: 10,
      period: { from: '2027-01-10', to: '2027-02-09' },
      continues: false,
    });
  });

  it('early payment continues after paidUntil with the same anchor', () => {
    expect(
      renewalPeriod({ receivedOn: '2027-02-20', paidUntil: '2027-02-27', billingAnchorDay: 31 }),
    ).toEqual({
      anchorDay: 31,
      period: { from: '2027-02-28', to: '2027-03-30' },
      continues: true,
    });
  });

  it('payment during grace (up to paidUntil + 7) continues; grace days are charged', () => {
    const facts = { paidUntil: '2027-01-30', billingAnchorDay: 31 };
    expect(renewalPeriod({ ...facts, receivedOn: '2027-02-06' })).toEqual({
      anchorDay: 31,
      period: { from: '2027-01-31', to: '2027-02-27' },
      continues: true,
    });
  });

  it('payment after grace starts a new anchor on the received date', () => {
    const facts = { paidUntil: '2027-01-30', billingAnchorDay: 31 };
    expect(renewalPeriod({ ...facts, receivedOn: '2027-02-07' })).toEqual({
      anchorDay: 7,
      period: { from: '2027-02-07', to: '2027-03-06' },
      continues: false,
    });
  });

  it('passes months through (12 months, continuing)', () => {
    expect(
      renewalPeriod({
        receivedOn: '2027-01-14',
        paidUntil: '2027-01-14',
        billingAnchorDay: 15,
        months: 12,
      }).period,
    ).toEqual({ from: '2027-01-15', to: '2028-01-14' });
  });

  it('refuses an invalid received date', () => {
    expect(() =>
      renewalPeriod({ receivedOn: '2027-02-30', paidUntil: null, billingAnchorDay: null }),
    ).toThrow(/Invalid date/);
  });
});

describe('proRataExtraSeats', () => {
  const april = { from: '2027-04-01', to: '2027-04-30' };

  it('charges the difference x days left / period days (5 -> 6, day 16 of 30)', () => {
    expect(
      proRataExtraSeats({ currentSeats: 5, newSeats: 6, period: april, effectiveOn: '2027-04-16' }),
    ).toEqual({ amount: '25.00', monthlyDifference: 50, days: 15, periodDays: 30 });
  });

  it('charges the full difference on the first day and one day on the last', () => {
    expect(
      proRataExtraSeats({ currentSeats: 1, newSeats: 3, period: april, effectiveOn: '2027-04-01' })
        .amount,
    ).toBe('150.00');
    // 50 / 30 = 1.666... -> 1.67
    expect(
      proRataExtraSeats({ currentSeats: 5, newSeats: 6, period: april, effectiveOn: '2027-04-30' }),
    ).toMatchObject({ amount: '1.67', days: 1 });
  });

  it('rounds exactly half a paisa up', () => {
    // 16-day period, Rs 50 difference: 1 day = 5000 / 16 = 312.5 paise -> 313
    const period = { from: '2027-02-01', to: '2027-02-16' };
    expect(
      proRataExtraSeats({ currentSeats: 5, newSeats: 6, period, effectiveOn: '2027-02-16' }).amount,
    ).toBe('3.13');
    // 3 days = 15000 / 16 = 937.5 -> 938
    expect(
      proRataExtraSeats({ currentSeats: 5, newSeats: 6, period, effectiveOn: '2027-02-14' }).amount,
    ).toBe('9.38');
  });

  it('multiplies by the months of a yearly period', () => {
    // 2027 (365 days), +Rs 50/month x 12, 184 days left: 6000000 x 184 / 365 /100 = 30246.57 -> 30247 paise
    expect(
      proRataExtraSeats({
        currentSeats: 5,
        newSeats: 6,
        period: { from: '2027-01-01', to: '2027-12-31' },
        periodMonths: 12,
        effectiveOn: '2027-07-01',
      }),
    ).toEqual({ amount: '302.47', monthlyDifference: 50, days: 184, periodDays: 365 });
  });

  it('is Rs 0.00 for 4 -> 5 seats (same price)', () => {
    expect(
      proRataExtraSeats({ currentSeats: 4, newSeats: 5, period: april, effectiveOn: '2027-04-10' })
        .amount,
    ).toBe('0.00');
  });

  it('refuses invalid inputs', () => {
    const base = { currentSeats: 5, newSeats: 6, period: april, effectiveOn: '2027-04-10' };
    expect(() => proRataExtraSeats({ ...base, newSeats: 5 })).toThrow(/more seats/);
    expect(() => proRataExtraSeats({ ...base, newSeats: 4 })).toThrow(/more seats/);
    expect(() => proRataExtraSeats({ ...base, effectiveOn: '2027-03-31' })).toThrow(/outside/);
    expect(() => proRataExtraSeats({ ...base, effectiveOn: '2027-05-01' })).toThrow(/outside/);
    expect(() =>
      proRataExtraSeats({ ...base, period: { from: '2027-04-30', to: '2027-04-01' } }),
    ).toThrow(/ends before/);
    expect(() => proRataExtraSeats({ ...base, periodMonths: 0 })).toThrow(/Months/);
    expect(() => proRataExtraSeats({ ...base, periodMonths: 13 })).toThrow(/Months/);
    expect(() => proRataExtraSeats({ ...base, newSeats: 1001 })).toThrow(/Seats/);
  });
});

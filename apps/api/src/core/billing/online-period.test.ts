/** The period of the first online charge (pure). Dates are worked out by hand. */
import { describe, expect, it } from 'vitest';
import { firstOnlinePeriod } from './online-period.js';

const paid = { paidUntil: '2027-01-10', billingAnchorDay: 11 };

describe('positive cases', () => {
  it('paid in grace starts a new period on the payment date with a new renewal day', () => {
    expect(firstOnlinePeriod({ ...paid, receivedOn: '2027-01-15' })).toEqual({
      anchorDay: 15,
      period: { from: '2027-01-15', to: '2027-02-14' },
      continues: false,
    });
  });

  it('the first payment after a trial starts on the payment date', () => {
    const never = { paidUntil: null, billingAnchorDay: null };
    expect(firstOnlinePeriod({ ...never, receivedOn: '2027-01-15', months: 12 })).toEqual({
      anchorDay: 15,
      period: { from: '2027-01-15', to: '2028-01-14' },
      continues: false,
    });
  });
});

describe('negative cases', () => {
  it('does not start again while paid time is left: no paid day is lost', () => {
    expect(firstOnlinePeriod({ ...paid, receivedOn: '2027-01-05' })).toEqual({
      anchorDay: 11,
      period: { from: '2027-01-11', to: '2027-02-10' },
      continues: true,
    });
  });
});

describe('edge cases', () => {
  it('counts the last paid day as paid and the day after as a new start', () => {
    expect(firstOnlinePeriod({ ...paid, receivedOn: '2027-01-10' }).continues).toBe(true);
    expect(firstOnlinePeriod({ ...paid, receivedOn: '2027-01-11' })).toEqual({
      anchorDay: 11,
      period: { from: '2027-01-11', to: '2027-02-10' },
      continues: false,
    });
  });

  it('takes the short month day as the renewal day, as Razorpay does', () => {
    const input = { paidUntil: '2027-02-27', billingAnchorDay: 31, receivedOn: '2027-02-28' };
    expect(firstOnlinePeriod(input)).toMatchObject({
      anchorDay: 28,
      period: { from: '2027-02-28', to: '2027-03-27' },
    });
  });
});

/**
 * The payment rules for a Razorpay charge (pure): the money is taken, so nothing is refused, and
 * the first charge of a subscription has its own period. Dates are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { chainFacts, planPayment, type PlanInput, type PostedPayment } from './payment-plan.js';

const paid = { paidUntil: '2027-04-09', billingAnchorDay: 10, seats: 3 };

function plan(overrides: Partial<PlanInput>) {
  const receivedOn = overrides.receivedOn ?? '2027-04-08';
  return planPayment({
    facts: paid,
    posted: [],
    today: receivedOn,
    kind: 'SUBSCRIPTION',
    seats: 3,
    months: 1,
    receivedOn,
    charge: { first: false },
    ...overrides,
  });
}

function posted(id: string, periodFrom: string, periodTo: string): PostedPayment {
  return {
    id,
    number: `SUB-0127-000${id}`,
    kind: 'SUBSCRIPTION',
    seats: 1,
    periodFrom,
    periodTo,
    createdAt: new Date(`${periodFrom}T06:00:00Z`),
  };
}

describe('positive cases', () => {
  it('records an early charge for fewer users and keeps the higher number in use', () => {
    const result = plan({ seats: 2 });
    expect(result).toMatchObject({ seats: 2, periodFrom: '2027-04-10', periodTo: '2027-05-09' });
    expect(result.after).toEqual({ paidUntil: '2027-05-09', billingAnchorDay: 10, seats: 3 });
  });

  it('records an early charge for more users and gives them at once', () => {
    expect(plan({ seats: 6 }).after.seats).toBe(6);
  });

  it('starts a new period on the payment date for a first charge in grace', () => {
    expect(plan({ receivedOn: '2027-04-14', charge: { first: true } })).toMatchObject({
      periodFrom: '2027-04-14',
      periodTo: '2027-05-13',
      startsNewPeriod: true,
      after: { paidUntil: '2027-05-13', billingAnchorDay: 14, seats: 3 },
    });
  });
});

describe('negative cases', () => {
  it('still refuses the same early payment when the team types it', () => {
    expect(() => plan({ seats: 2, charge: undefined })).toThrow(/has not started yet/);
  });

  it('a payment typed by the team in grace keeps the old period and renewal day', () => {
    expect(plan({ receivedOn: '2027-04-14', charge: undefined })).toMatchObject({
      periodFrom: '2027-04-10',
      after: { paidUntil: '2027-05-09', billingAnchorDay: 10 },
    });
  });
});

describe('edge cases', () => {
  it('a later charge that succeeds in grace continues the old period', () => {
    expect(plan({ receivedOn: '2027-04-14' })).toMatchObject({
      periodFrom: '2027-04-10',
      periodTo: '2027-05-09',
      after: { billingAnchorDay: 10 },
    });
  });

  it('uses the paid number of users, also a lower one, once the period has started', () => {
    expect(plan({ receivedOn: '2027-04-10', seats: 2 }).after.seats).toBe(2);
  });

  it('finds the new renewal day again after a cancel, even one day after the old period', () => {
    // Renewal day 31: 31 Jan – 27 Feb. An online payment on 28 Feb makes the day 28.
    const first = posted('1', '2027-01-31', '2027-02-27');
    const online = posted('2', '2027-02-28', '2027-03-27');
    expect(chainFacts([first, online])).toEqual({ paidUntil: '2027-03-27', billingAnchorDay: 28 });
    // Continued by the team instead: 28 Feb – 30 Mar, the day stays 31.
    const manual = posted('2', '2027-02-28', '2027-03-30');
    expect(chainFacts([first, manual])).toEqual({ paidUntil: '2027-03-30', billingAnchorDay: 31 });
  });
});

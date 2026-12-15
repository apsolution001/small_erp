import { describe, expect, it } from 'vitest';
import {
  GRACE_DAYS,
  graceEndsOn,
  subscriptionAccess,
  subscriptionStatus,
  trialEndsOn,
  type SubscriptionFacts,
} from './subscription-status.js';
import { seatLimitMessage } from './subscription-summary.js';

/** Noon in India on the given India date. */
function onIndiaDate(date: string): Date {
  return new Date(`${date}T06:30:00.000Z`);
}

function status(today: string, facts: Partial<Omit<SubscriptionFacts, 'now'>>): string {
  return subscriptionStatus({
    now: onIndiaDate(today),
    trialEndsOn: '2027-01-14',
    paidUntil: null,
    suspended: false,
    ...facts,
  });
}

describe('trialEndsOn / graceEndsOn', () => {
  it('counts the sign-up day as trial day 1 (14 days)', () => {
    expect(trialEndsOn('2027-01-01')).toBe('2027-01-14');
    expect(trialEndsOn('2027-02-20')).toBe('2027-03-05');
  });

  it('ends grace 7 days after paidUntil', () => {
    expect(GRACE_DAYS).toBe(7);
    expect(graceEndsOn('2027-02-10')).toBe('2027-02-17');
  });
});

describe('subscriptionStatus', () => {
  it('is trial up to and including the last trial day', () => {
    expect(status('2027-01-01', {})).toBe('trial');
    expect(status('2027-01-14', {})).toBe('trial');
  });

  it('goes straight to expired after an unpaid trial (no grace)', () => {
    expect(status('2027-01-15', {})).toBe('expired');
  });

  it('is active on paidUntil, grace for 7 more days, expired on day 8', () => {
    const paid = { paidUntil: '2027-02-10' };
    expect(status('2027-02-01', paid)).toBe('active');
    expect(status('2027-02-10', paid)).toBe('active');
    expect(status('2027-02-11', paid)).toBe('grace');
    expect(status('2027-02-17', paid)).toBe('grace'); // paidUntil + 7
    expect(status('2027-02-18', paid)).toBe('expired'); // paidUntil + 8
  });

  it('judges by the India date, not the UTC date', () => {
    const facts = { trialEndsOn: '2027-01-14', paidUntil: null, suspended: false };
    expect(subscriptionStatus({ ...facts, now: new Date('2027-01-14T18:29:59Z') })).toBe('trial');
    expect(subscriptionStatus({ ...facts, now: new Date('2027-01-14T18:30:00Z') })).toBe('expired');
  });

  it('puts suspended above every other status', () => {
    expect(status('2027-01-05', { suspended: true })).toBe('suspended');
    expect(status('2027-02-01', { suspended: true, paidUntil: '2027-02-10' })).toBe('suspended');
    expect(status('2027-02-12', { suspended: true, paidUntil: '2027-02-10' })).toBe('suspended');
    expect(status('2027-06-01', { suspended: true })).toBe('suspended');
  });

  it('maps statuses to access', () => {
    const base = { trialEndsOn: '2027-01-14', paidUntil: '2027-02-10', suspended: false };
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-01') })).toBe('full');
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-15') })).toBe('full');
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-18') })).toBe('read_only');
    expect(subscriptionAccess({ ...base, suspended: true, now: onIndiaDate('2027-02-01') })).toBe(
      'none',
    );
  });
});

describe('seatLimitMessage', () => {
  it('uses the trial text, singular and plural', () => {
    expect(seatLimitMessage(1, 'trial')).toBe(
      'The free trial allows 1 user. Contact Cipherverse to add more users.',
    );
    expect(seatLimitMessage(3, 'trial')).toBe(
      'The free trial allows 3 users. Contact Cipherverse to add more users.',
    );
  });

  it('uses the paid text, singular and plural', () => {
    expect(seatLimitMessage(1, 'active')).toBe(
      'Your 1 paid user is already in use. Contact Cipherverse to add a user.',
    );
    expect(seatLimitMessage(5, 'grace')).toBe(
      'All 5 paid users are in use. Contact Cipherverse to add a user.',
    );
  });
});

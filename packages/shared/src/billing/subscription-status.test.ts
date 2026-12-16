import { describe, expect, it } from 'vitest';
import {
  canExtendUnpaidPeriod,
  GRACE_DAYS,
  graceEndsOn,
  isUnpaidPeriod,
  SUBSCRIPTION_ACCESS,
  subscriptionAccess,
  subscriptionStatus,
  trialEndsOn,
  type SubscriptionFacts,
  type SubscriptionStatus,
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
    trialKind: 'TRIAL',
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
    const facts = {
      trialEndsOn: '2027-01-14',
      trialKind: 'TRIAL',
      paidUntil: null,
      suspended: false,
    } as const;
    expect(subscriptionStatus({ ...facts, now: new Date('2027-01-14T18:29:59Z') })).toBe('trial');
    expect(subscriptionStatus({ ...facts, now: new Date('2027-01-14T18:30:00Z') })).toBe('expired');
  });

  it('puts suspended above every other status', () => {
    expect(status('2027-01-05', { suspended: true })).toBe('suspended');
    expect(status('2027-01-05', { suspended: true, trialKind: 'FREE' })).toBe('suspended');
    expect(status('2027-02-01', { suspended: true, paidUntil: '2027-02-10' })).toBe('suspended');
    expect(status('2027-02-12', { suspended: true, paidUntil: '2027-02-10' })).toBe('suspended');
    expect(status('2027-06-01', { suspended: true })).toBe('suspended');
  });

  it('maps statuses to access', () => {
    const base = {
      trialEndsOn: '2027-01-14',
      trialKind: 'TRIAL',
      paidUntil: '2027-02-10',
      suspended: false,
    } as const;
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-01') })).toBe('full');
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-15') })).toBe('full');
    expect(subscriptionAccess({ ...base, now: onIndiaDate('2027-02-18') })).toBe('read_only');
    expect(subscriptionAccess({ ...base, suspended: true, now: onIndiaDate('2027-02-01') })).toBe(
      'none',
    );
  });
});

describe('subscriptionStatus of a free period (trialKind FREE, owner 2026-12-16)', () => {
  const free = { trialKind: 'FREE', trialEndsOn: '2027-03-31' } as const;

  it('is free, with full access, up to and including the last free day', () => {
    expect(status('2027-01-01', free)).toBe('free');
    expect(status('2027-03-31', free)).toBe('free');
    expect(
      subscriptionAccess({
        ...free,
        paidUntil: null,
        suspended: false,
        now: onIndiaDate('2027-03-31'),
      }),
    ).toBe('full');
  });

  it('is expired (read-only, no grace) the day after the last free day', () => {
    expect(status('2027-04-01', free)).toBe('expired');
    expect(
      subscriptionAccess({
        ...free,
        paidUntil: null,
        suspended: false,
        now: onIndiaDate('2027-04-01'),
      }),
    ).toBe('read_only');
  });

  it('turns at India midnight, not UTC midnight', () => {
    const facts = { ...free, paidUntil: null, suspended: false };
    expect(subscriptionStatus({ ...facts, now: new Date('2027-03-31T18:29:59Z') })).toBe('free');
    expect(subscriptionStatus({ ...facts, now: new Date('2027-03-31T18:30:00Z') })).toBe('expired');
  });

  it('is active when a payment covers today (a paid period beats the free period)', () => {
    // Paid on 2027-02-10 for one month while the free period ran until 2027-03-31.
    expect(status('2027-02-10', { ...free, paidUntil: '2027-03-09' })).toBe('active');
    expect(status('2027-03-09', { ...free, paidUntil: '2027-03-09' })).toBe('active');
  });

  it('keeps the trial kind out of the paid statuses', () => {
    const paid = { trialKind: 'FREE', trialEndsOn: '2027-01-14', paidUntil: '2027-02-10' } as const;
    expect(status('2027-02-11', paid)).toBe('grace');
    expect(status('2027-02-18', paid)).toBe('expired');
  });
});

describe('SUBSCRIPTION_ACCESS / isUnpaidPeriod', () => {
  it('gives full access in every running status and read-only / none at the end', () => {
    expect(SUBSCRIPTION_ACCESS).toEqual({
      trial: 'full',
      free: 'full',
      active: 'full',
      grace: 'full',
      expired: 'read_only',
      suspended: 'none',
    });
  });

  it('calls only trial and free unpaid periods', () => {
    const unpaid = (['trial', 'free', 'active', 'grace', 'expired', 'suspended'] as const).filter(
      isUnpaidPeriod,
    );
    expect(unpaid).toEqual(['trial', 'free']);
  });
});

describe('canExtendUnpaidPeriod', () => {
  it.each<[SubscriptionStatus, string | null, boolean]>([
    ['trial', null, true],
    ['free', null, true],
    ['expired', null, true], // never paid
    ['expired', '2027-01-31', false], // had a paid period
    ['active', '2027-03-31', false],
    ['grace', '2027-01-31', false],
    ['suspended', null, false],
    ['suspended', '2027-03-31', false],
  ])('%s with paidUntil %s → %s', (s, paidUntil, expected) => {
    expect(canExtendUnpaidPeriod({ status: s, paidUntil })).toBe(expected);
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

  it('uses the free plan text, singular and plural', () => {
    expect(seatLimitMessage(1, 'free')).toBe(
      'Your free plan allows 1 user. Contact Cipherverse to add more users.',
    );
    expect(seatLimitMessage(5, 'free')).toBe(
      'Your free plan allows 5 users. Contact Cipherverse to add more users.',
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

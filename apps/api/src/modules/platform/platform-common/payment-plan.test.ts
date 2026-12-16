/**
 * `planSeatChange` (pure): during a FREE period (status `free`; the service passes
 * `inFreePeriod` = status is `free`) the team may set any other number of users (owner
 * 2026-12-16); outside it the old rule stays (only more users at the same monthly price in a
 * running paid period), including for a free organization that has paid or whose period ended.
 */
import { describe, expect, it } from 'vitest';
import { isAppError } from '../../../core/http/app-error.js';
import { planSeatChange, type PostedPayment } from './payment-plan.js';

const unpaid = { paidUntil: null, billingAnchorDay: null, seats: 5 };

function refusalMessage(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (isAppError(error) && error.code === 'not_allowed') return error.message;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('planSeatChange in a free period', () => {
  it('raises and lowers the seats without a payment', () => {
    const input = { facts: unpaid, posted: [], today: '2027-01-10', inFreePeriod: true };
    expect(planSeatChange({ ...input, seats: 12 })).toEqual({ ...unpaid, seats: 12 });
    expect(planSeatChange({ ...input, seats: 1 })).toEqual({ ...unpaid, seats: 1 });
  });

  it('refuses the same number', () => {
    expect(
      refusalMessage(() =>
        planSeatChange({
          facts: unpaid,
          posted: [],
          today: '2027-01-10',
          seats: 5,
          inFreePeriod: true,
        }),
      ),
    ).toBe('The organization already has 5 users.');
  });
});

describe('planSeatChange outside a free period (unchanged rule)', () => {
  it('a sign-up trial (no paid period) is refused', () => {
    const message = refusalMessage(() =>
      planSeatChange({
        facts: { ...unpaid, seats: 1 },
        posted: [],
        today: '2027-01-10',
        seats: 2,
        inFreePeriod: false,
      }),
    );
    expect(message).toContain('No paid period is running today');
  });

  it('4 → 5 users during a paid period is still allowed (same monthly price)', () => {
    const period: PostedPayment = {
      id: 'p1',
      number: 'SUB-0127-0001',
      kind: 'SUBSCRIPTION',
      seats: 4,
      periodFrom: '2027-01-05',
      periodTo: '2027-02-04',
      createdAt: new Date('2027-01-05T10:00:00Z'),
    };
    const facts = { paidUntil: '2027-02-04', billingAnchorDay: 5, seats: 4 };
    expect(
      planSeatChange({
        facts,
        posted: [period],
        today: '2027-01-10',
        seats: 5,
        inFreePeriod: false,
      }),
    ).toEqual({ ...facts, seats: 5 });
  });
});

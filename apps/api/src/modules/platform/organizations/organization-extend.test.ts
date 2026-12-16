/**
 * The Extend rule (owner 2026-12-16), pure: a running trial or free period, or one that already
 * ended for an organization that never paid; only to a day after the current last day AND after
 * today. Paid, grace, expired-after-paid and suspended organizations are refused with what to do
 * instead.
 */
import { describe, expect, it } from 'vitest';
import { isAppError } from '../../../core/http/app-error.js';
import { planExtension, periodName } from './organization-extend.js';

const base = {
  status: 'free',
  trialKind: 'FREE',
  trialEndsOn: '2027-01-31',
  paidUntil: null,
  today: '2027-01-10',
  until: '2027-02-28',
} as const;

function refusal(run: () => unknown): { code: string; message: string; details: unknown } {
  try {
    run();
  } catch (error) {
    if (isAppError(error)) {
      return { code: error.code, message: error.message, details: error.details };
    }
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('planExtension: running period', () => {
  it('extends a free period and a sign-up trial to a later day', () => {
    expect(planExtension(base)).toEqual({ from: '2027-01-31', to: '2027-02-28' });
    expect(
      planExtension({ ...base, status: 'trial', trialKind: 'TRIAL', until: '2027-02-01' }),
    ).toEqual({ from: '2027-01-31', to: '2027-02-01' });
  });

  it('extends on the last day of the period itself', () => {
    expect(planExtension({ ...base, today: '2027-01-31', until: '2027-02-01' })).toEqual({
      from: '2027-01-31',
      to: '2027-02-01',
    });
  });

  it.each(['2027-01-31', '2027-01-30'])('refuses %s (not after the current last day)', (until) => {
    const error = refusal(() => planExtension({ ...base, until }));
    expect(error.code).toBe('validation_failed');
    expect(JSON.stringify(error.details)).toContain('"path":"until"');
    expect(JSON.stringify(error.details)).toContain('free period (2027-01-31)');
  });
});

describe('planExtension: expired, never paid', () => {
  const expired = {
    ...base,
    status: 'expired',
    trialEndsOn: '2027-01-31',
    today: '2027-02-10',
  } as const;

  it('extends a free period that ended, from its old last day to the new one', () => {
    expect(planExtension({ ...expired, until: '2027-02-20' })).toEqual({
      from: '2027-01-31',
      to: '2027-02-20',
    });
  });

  it('extends a sign-up trial that ended', () => {
    expect(planExtension({ ...expired, trialKind: 'TRIAL', until: '2027-02-11' })).toEqual({
      from: '2027-01-31',
      to: '2027-02-11',
    });
  });

  it.each(['2027-02-05', '2027-02-10'])(
    'refuses %s: after the old last day but not after today',
    (until) => {
      const error = refusal(() => planExtension({ ...expired, until }));
      expect(error.code).toBe('validation_failed');
      expect(JSON.stringify(error.details)).toContain('"path":"until"');
      expect(JSON.stringify(error.details)).toContain('Choose a day after today (2027-02-10).');
    },
  );
});

describe('planExtension: refused', () => {
  it.each([
    ['active', '2027-03-31', 'recording a payment'],
    ['grace', '2027-01-05', 'renewal payment'],
    ['expired', '2027-01-05', 'had a paid period'],
    ['suspended', null, 'Unsuspend'],
    ['suspended', '2027-03-31', 'Unsuspend'],
  ] as const)('refuses a %s organization (paidUntil %s)', (status, paidUntil, text) => {
    const error = refusal(() =>
      planExtension({ ...base, status, paidUntil, today: '2027-02-10', until: '2027-04-30' }),
    );
    expect(error.code).toBe('not_allowed');
    expect(error.message).toContain(text);
  });
});

describe('periodName', () => {
  it('names the period by its kind', () => {
    expect(periodName('FREE')).toBe('free period');
    expect(periodName('TRIAL')).toBe('trial');
  });
});

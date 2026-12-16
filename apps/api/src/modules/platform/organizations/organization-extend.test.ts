/**
 * The Extend rule (owner 2026-12-16), pure: only a running trial or free period, only to a later
 * day; paid, grace, expired and suspended organizations are refused with what to do instead.
 */
import { describe, expect, it } from 'vitest';
import { isAppError } from '../../../core/http/app-error.js';
import { planExtension, periodName } from './organization-extend.js';

const base = {
  status: 'trial',
  trialKind: 'FREE',
  trialEndsOn: '2027-01-31',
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

describe('planExtension', () => {
  it('extends a free period and a sign-up trial to a later day', () => {
    expect(planExtension(base)).toEqual({ from: '2027-01-31', to: '2027-02-28' });
    expect(planExtension({ ...base, trialKind: 'TRIAL', until: '2027-02-01' })).toEqual({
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

  it.each([
    ['active', 'recording a payment'],
    ['grace', 'renewal payment'],
    ['expired', 'already ended'],
    ['suspended', 'Unsuspend'],
  ] as const)('refuses a %s organization', (status, text) => {
    const error = refusal(() => planExtension({ ...base, status }));
    expect(error.code).toBe('not_allowed');
    expect(error.message).toContain(text);
  });

  it('names the period by its kind', () => {
    expect(periodName('FREE')).toBe('free period');
    expect(periodName('TRIAL')).toBe('trial');
  });
});

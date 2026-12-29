/**
 * Sign-up without a page: what is kept in sessionStorage between the steps, the "start again"
 * error and the organization form's request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowser, memoryStorage } from '@/components/document/control-test-utils';
import { ApiError } from '../api/api-error';
import { serverFormErrors } from '../forms/server-errors';
import { signupExpiredMessage } from './signup-errors';
import {
  EMPTY_ORGANIZATION,
  ORGANIZATION_ERRORS,
  toOrganizationRequest,
} from './signup-organization-form';
import {
  clearSignupProgress,
  loadSignupProgress,
  progressFromStart,
  saveSignupProgress,
} from './signup-progress';

const KEY = 'small-erp:signup';
const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const DETAILS = { name: 'Ravi', email: 'ravi@shop.com', mobile: '9876543210' };
const STARTED = {
  token: 'token-1',
  email: 'ravi@shop.com',
  otpExpiresAt: '2027-01-15T10:00:00.000Z',
  resendAfterSeconds: 60,
};
const progress = () => progressFromStart(DETAILS, STARTED, NOW);

let browser: ReturnType<typeof installBrowser>;
beforeEach(() => {
  browser = installBrowser();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('positive cases', () => {
  it('builds the progress from the first step, with the resend time in the future', () => {
    expect(progress()).toEqual({
      details: DETAILS,
      token: 'token-1',
      sentTo: 'ravi@shop.com',
      resendAt: NOW + 60_000,
      startedAt: NOW,
      verified: false,
    });
  });

  it('gives back what was saved, so a refresh continues on the same step', () => {
    saveSignupProgress({ ...progress(), verified: true });
    expect(loadSignupProgress(NOW + 1000)).toEqual({
      progress: { ...progress(), verified: true },
      expired: false,
    });
  });

  it('names the two warehouses the way the form does', () => {
    const error = new ApiError(400, 'validation_failed', 'Some fields are not valid.', {
      fields: [{ path: 'warehouses.1', message: 'Use a different name.' }],
    });
    expect(serverFormErrors(error, ORGANIZATION_ERRORS)).toEqual({
      fields: { 'warehouses[1]': 'Use a different name.' },
      form: null,
    });
  });

  it('sends the organization values as typed and starts with one warehouse', () => {
    expect(EMPTY_ORGANIZATION.warehouses).toEqual(['Main Warehouse']);
    const values = { ...EMPTY_ORGANIZATION, companyName: 'Ravi Steel', warehouses: ['A', 'B'] };
    expect(toOrganizationRequest(values)).toEqual(values);
  });

  it('reads the message of an expired sign-up', () => {
    const error = new ApiError(410, 'signup_expired', 'This sign-up has expired. Start again.');
    expect(signupExpiredMessage(error)).toBe('This sign-up has expired. Start again.');
  });
});

describe('negative cases', () => {
  it('never puts a password into sessionStorage', () => {
    saveSignupProgress(progress());
    const stored = browser.sessionStorage.getItem(KEY) ?? '';
    expect(stored).toContain('token-1');
    expect(stored.toLowerCase()).not.toContain('password');
  });

  it('does not treat other failures as an expired sign-up', () => {
    expect(signupExpiredMessage(new ApiError(422, 'otp_invalid', 'Wrong code.'))).toBeNull();
    expect(signupExpiredMessage(new ApiError(429, 'rate_limited', 'Wait.'))).toBeNull();
    expect(signupExpiredMessage(new Error('boom'))).toBeNull();
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['a value that is not an object', '42'],
    ['null', 'null'],
    ['an object without a token', '{"sentTo":"a@b.in","verified":false}'],
  ])('throws away %s and starts fresh', (_name, text) => {
    browser.sessionStorage.setItem(KEY, text);
    expect(loadSignupProgress(NOW)).toEqual({ progress: null, expired: false });
    expect(browser.sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe('edge cases', () => {
  it('has nothing to give when nothing was saved', () => {
    expect(loadSignupProgress(NOW)).toEqual({ progress: null, expired: false });
  });

  it('expires exactly 24 hours after the start and removes the entry', () => {
    saveSignupProgress(progress());
    expect(loadSignupProgress(NOW + DAY - 1).expired).toBe(false);
    expect(loadSignupProgress(NOW + DAY)).toEqual({ progress: null, expired: true });
    expect(browser.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('forgets the sign-up when cleared', () => {
    saveSignupProgress(progress());
    clearSignupProgress();
    expect(loadSignupProgress(NOW).progress).toBeNull();
  });

  it('keeps working when the storage is full', () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    browser.sessionStorage = storage;
    expect(() => {
      saveSignupProgress(progress());
    }).not.toThrow();
  });

  it('keeps working when reading the storage itself is blocked', () => {
    Object.defineProperty(browser, 'sessionStorage', {
      get: () => {
        throw new Error('SecurityError');
      },
    });
    expect(loadSignupProgress(NOW)).toEqual({ progress: null, expired: false });
    expect(() => {
      saveSignupProgress(progress());
      clearSignupProgress();
    }).not.toThrow();
  });
});

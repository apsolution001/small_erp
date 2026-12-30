/** The password-reset contract: what the steps accept and how input is cleaned. */
import { describe, expect, it } from 'vitest';
import {
  passwordResetCompleteSchema,
  passwordResetStartSchema,
  passwordResetVerifySchema,
} from './password-reset.js';

const TOKEN = 'a'.repeat(43);

describe('positive cases', () => {
  it('trims and lower-cases the email', () => {
    expect(passwordResetStartSchema.parse({ email: ' Ravi@Shop.com ' })).toEqual({
      email: 'ravi@shop.com',
    });
  });

  it('accepts a 6-digit code with leading zeros', () => {
    expect(passwordResetVerifySchema.parse({ token: TOKEN, otp: ' 001234 ' }).otp).toBe('001234');
  });
});

describe('negative cases', () => {
  it.each([[''], ['ravi'], ['ravi@']])('refuses the email %j', (email) => {
    expect(passwordResetStartSchema.safeParse({ email }).success).toBe(false);
  });

  it.each([['12345'], ['1234567'], ['12a456'], ['']])('refuses the code %j', (otp) => {
    expect(passwordResetVerifySchema.safeParse({ token: TOKEN, otp }).success).toBe(false);
  });

  it('refuses a malformed token', () => {
    const input = { token: 'short', newPassword: 'Strong-pass-2026' };
    expect(passwordResetCompleteSchema.safeParse(input).success).toBe(false);
  });
});

describe('edge cases', () => {
  it.each([
    [9, false],
    [10, true],
    [128, true],
    [129, false],
  ])('a new password of %i characters: %s', (length, ok) => {
    const input = { token: TOKEN, newPassword: 'x'.repeat(length) };
    expect(passwordResetCompleteSchema.safeParse(input).success).toBe(ok);
  });

  it('never trims the new password', () => {
    const newPassword = '  spaces kept  ';
    expect(passwordResetCompleteSchema.parse({ token: TOKEN, newPassword }).newPassword).toBe(
      newPassword,
    );
  });
});

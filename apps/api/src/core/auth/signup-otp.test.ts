/** Secrets of the public sign-up (`signup-otp.ts`), without a database. */
import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generateOtp,
  generateSignupToken,
  hashOtp,
  hashSignupToken,
  otpMatches,
} from './signup-otp.js';

const TOKEN = 'a'.repeat(43);
const stored = createHmac('sha256', TOKEN).update('012345').digest('hex');

describe('positive cases', () => {
  it('makes a token of 43 base64url characters that differs every time', () => {
    const first = generateSignupToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateSignupToken()).not.toBe(first);
  });

  it('stores the token as SHA-256 and the code as an HMAC keyed with the token', () => {
    expect(hashSignupToken(TOKEN)).toBe(createHash('sha256').update(TOKEN).digest('hex'));
    expect(hashOtp(TOKEN, '012345')).toBe(stored);
    expect(otpMatches(stored, TOKEN, '012345')).toBe(true);
  });
});

describe('negative cases', () => {
  it('does not match another code or another token', () => {
    expect(otpMatches(stored, TOKEN, '012346')).toBe(false);
    expect(otpMatches(stored, 'b'.repeat(43), '012345')).toBe(false);
  });
});

describe('edge cases', () => {
  it.each(['', 'not-hex', 'abcd'])('never matches the stored value %j', (value) => {
    expect(otpMatches(value, TOKEN, '012345')).toBe(false);
  });

  it('always makes six digits, keeping leading zeros', () => {
    for (let i = 0; i < 500; i += 1) expect(generateOtp()).toMatch(/^\d{6}$/);
  });
});

/**
 * Secrets of the public sign-up and of the password reset (password-reset.service.ts): the
 * browser's token and the 6-digit OTP. Pure, no database.
 *
 * - The token is 256 random bits; only its SHA-256 is stored, so a copy of the table opens nothing.
 * - A 6-digit code has only a million values, so a plain hash of it could be reversed at once. It is
 *   stored as an HMAC keyed with the plain token, which the server never stores: the code can't be
 *   found from the table, and a hash copied to another row matches nothing there.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { OTP_LENGTH } from '@erp/shared';

const TOKEN_BYTES = 32;

/** 43 base64url characters (the contract's token format). */
export function generateSignupToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashSignupToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** `OTP_LENGTH` digits from the CSPRNG, leading zeros kept. */
export function generateOtp(): string {
  return String(randomInt(10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
}

export function hashOtp(token: string, otp: string): string {
  return createHmac('sha256', token).update(otp).digest('hex');
}

/** Compares in constant time. An empty or malformed stored hash never matches. */
export function otpMatches(storedHash: string, token: string, otp: string): boolean {
  const stored = Buffer.from(storedHash, 'hex');
  const typed = Buffer.from(hashOtp(token, otp), 'hex');
  return stored.length === typed.length && timingSafeEqual(stored, typed);
}

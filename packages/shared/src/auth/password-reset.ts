/**
 * Forgotten password by email (owner 2026-12-30). Routes under `/api`, public:
 *
 *   POST /auth/password-reset/start     { email }              → PasswordResetStarted
 *   POST /auth/password-reset/resend    { token }              → PasswordResetStarted
 *   POST /auth/password-reset/verify    { token, otp }         → { verified }   422 otp_invalid
 *   POST /auth/password-reset/complete  { token, newPassword } → 204            410 password_reset_expired
 *
 * The code follows the sign-up's OTP rules (`signup.ts`). `start` and `resend` answer the same
 * whether or not the email has an account, so the screen must say "if this email has an account".
 * After `complete` the user logs in with the new password; every old session has ended.
 */
import { z } from 'zod';
import { emailSchema, newPasswordSchema } from './auth.js';
import { OTP_MAX_SENDS, otpSchema } from './signup.js';

export const PASSWORD_RESET_ROUTES = {
  start: '/auth/password-reset/start',
  resend: '/auth/password-reset/resend',
  verify: '/auth/password-reset/verify',
  complete: '/auth/password-reset/complete',
} as const;

/** The whole reset must be completed within this time. */
export const PASSWORD_RESET_VALID_MINUTES = 60;
/** Codes one email address may be sent per hour, over all its resets. */
export const PASSWORD_RESET_EMAILS_PER_HOUR = OTP_MAX_SENDS;

const passwordResetTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'Start the password reset again.');

export const passwordResetStartSchema = z.object({ email: emailSchema });
export type PasswordResetStartInput = z.input<typeof passwordResetStartSchema>;

export const passwordResetStartedSchema = z.object({
  token: z.string(),
  /** The address as the server read it (trimmed, lower case). */
  email: z.string(),
  otpExpiresAt: z.iso.datetime({ offset: true }),
  resendAfterSeconds: z.int().nonnegative(),
});
export type PasswordResetStarted = z.infer<typeof passwordResetStartedSchema>;

export const passwordResetResendSchema = z.object({ token: passwordResetTokenSchema });

export const passwordResetVerifySchema = z.object({
  token: passwordResetTokenSchema,
  otp: otpSchema,
});
export type PasswordResetVerifyInput = z.input<typeof passwordResetVerifySchema>;
export const passwordResetVerifiedSchema = z.object({ verified: z.literal(true) });

export const passwordResetCompleteSchema = z.object({
  token: passwordResetTokenSchema,
  newPassword: newPasswordSchema,
});
export type PasswordResetCompleteInput = z.input<typeof passwordResetCompleteSchema>;

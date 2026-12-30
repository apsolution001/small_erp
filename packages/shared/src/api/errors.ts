/**
 * The one error shape of the API: `{ error: { code, message, details? } }`.
 * `message` is user-facing English text; `code` drives logic in the web app.
 */
import { z } from 'zod';

export const apiErrorCodeSchema = z.enum([
  // generic
  'validation_failed',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  // a business rule refuses the action (e.g. deactivate the last active admin)
  'not_allowed',
  'rate_limited',
  'internal_error',
  'service_unavailable',
  // login system
  'invalid_credentials',
  'email_taken',
  'account_locked',
  'account_disabled',
  'password_change_required',
  // stock: a save would take stock on hand below zero (negative stock is blocked)
  'insufficient_stock',
  // document numbering: the month's PPP-MMYY-NNNN series has reached 9999
  'document_series_full',
  // subscription billing (owner 2026-12-15): expired = read-only, suspended = no login,
  // seats used up = no more active users
  'subscription_read_only',
  'organization_suspended',
  'seat_limit_reached',
  // sign-up steps (owner 2026-12-29): wrong or old OTP; the sign-up must be started again
  'otp_invalid',
  'signup_expired',
  // forgotten password (owner 2026-12-30): the reset must be started again
  'password_reset_expired',
  // online payment is not set up (Razorpay keys or the seller's GST details are missing)
  'payments_not_configured',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

/** Details of `validation_failed`: one entry per invalid field (path joined with "."). */
export const validationDetailsSchema = z.object({
  fields: z.array(z.object({ path: z.string(), message: z.string(), code: z.string().optional() })),
});

/** HTTP status used for each code. */
export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  validation_failed: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  not_allowed: 409,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
  invalid_credentials: 401,
  email_taken: 409,
  account_locked: 429,
  account_disabled: 403,
  password_change_required: 403,
  insufficient_stock: 422,
  document_series_full: 422,
  subscription_read_only: 403,
  organization_suspended: 403,
  seat_limit_reached: 409,
  otp_invalid: 422,
  signup_expired: 410,
  password_reset_expired: 410,
  payments_not_configured: 503,
};

/** Default user-facing texts; an endpoint may send a more specific text. */
export const API_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  validation_failed: 'Some fields are not valid. Check them and try again.',
  unauthorized: 'Your session has ended. Log in again.',
  forbidden: "You don't have permission to do this.",
  not_found: 'Not found. It may have been deleted.',
  conflict: 'This was changed by someone else. Reload and try again.',
  not_allowed: "This can't be done. Read the message for the reason.",
  rate_limited: 'Too many requests. Wait a minute and try again.',
  internal_error: 'Something went wrong on our side. Try again in a minute.',
  service_unavailable: 'The service is not available right now. Try again in a few minutes.',
  invalid_credentials: 'Email or password is wrong. Try again.',
  email_taken: 'An account with this email already exists. Log in instead.',
  account_locked: 'Too many failed attempts. Try again in 15 minutes.',
  account_disabled: 'This account is switched off. Contact your company admin.',
  password_change_required: 'Change your password to continue.',
  insufficient_stock: 'Not enough stock. Check the available quantity and try again.',
  document_series_full:
    'This month has reached 9999 documents of this type. Contact your company admin.',
  subscription_read_only:
    'Your subscription has expired. You can view and export, but not add or change anything. Choose a plan to continue.',
  organization_suspended: 'This organization is suspended. Contact Cipherverse.',
  seat_limit_reached: 'All paid users are in use. Contact Cipherverse to add a user.',
  otp_invalid: 'This code is wrong or has expired. Check it or send a new one.',
  signup_expired: 'This sign-up has expired. Start again.',
  password_reset_expired: 'This password reset has expired. Start again.',
  payments_not_configured: 'Online payment is not available right now. Contact Cipherverse.',
};

/** Fills `{name}` placeholders of a message template. */
export function formatMessage(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}

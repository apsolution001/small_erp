/**
 * Login system contract: sign-up, login, logout, session, change password.
 * All routes live under `/api/auth`. The session itself is an HTTP-only cookie set by the API;
 * the browser never sees a token.
 *
 * Owner decisions (2026-12-09): email + password login; public self sign-up creates a company and
 * its first admin user; no email verification yet; sessions last 7 days and slide while used;
 * forgotten passwords are reset by an admin with a temporary password the user must change.
 */
import { z } from 'zod';
import { companySubscriptionSchema } from '../billing/subscription-summary.js';
import { permissionKeySchema } from '../core/permissions.js';
import { purchasePostingSchema } from '../settings/purchase-posting.js';
import { salesPostingSchema } from '../settings/sales-posting.js';

export const AUTH_ROUTES = {
  signup: '/auth/signup',
  login: '/auth/login',
  logout: '/auth/logout',
  session: '/auth/session',
  changePassword: '/auth/change-password',
} as const;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Email: trimmed and lower-cased, so `Ravi@Shop.com ` and `ravi@shop.com` are one account. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address.').max(254, 'Email is too long.'));

/** New password rules (sign-up, change password). Never trimmed: spaces are allowed. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${String(PASSWORD_MIN_LENGTH)} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${String(PASSWORD_MAX_LENGTH)} characters.`);

/**
 * Indian mobile number, optional. Accepts spaces, dashes and a +91 / 91 / 0 prefix, and stores
 * the 10 digits only (e.g. `+91 98765-43210` → `9876543210`). Empty → null.
 */
export const mobileSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .pipe(
    z.union([
      z.literal('').transform(() => null),
      z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number.'),
    ]),
  );

const personNameSchema = z.string().trim().min(1, 'Enter your name.').max(100, 'Name is too long.');

const companyNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the company name.')
  .max(150, 'Company name is too long.');

export const signupRequestSchema = z.object({
  companyName: companyNameSchema,
  name: personNameSchema,
  email: emailSchema,
  // prefault (not default): the empty string still runs through mobileSchema and becomes null.
  mobile: mobileSchema.prefault(''),
  password: newPasswordSchema,
});
export type SignupRequest = z.input<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  // Never validate the length of an existing password at login: just reject empty input.
  password: z.string().min(1, 'Enter your password.').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.input<typeof loginRequestSchema>;

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.').max(PASSWORD_MAX_LENGTH),
    newPassword: newPasswordSchema,
  })
  .refine((value) => value.newPassword !== value.currentPassword, {
    path: ['newPassword'],
    error: 'Choose a password different from the current one.',
  });
export type ChangePasswordRequest = z.input<typeof changePasswordRequestSchema>;

export const sessionUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  mobile: z.string().nullable(),
  /** True after an admin reset: every route except session, logout and change password is blocked. */
  mustChangePassword: z.boolean(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const sessionCompanySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** When the logo was last uploaded; null without a logo. The sidebar builds the image URL from it. */
  logoUpdatedAt: z.iso.datetime({ offset: true }).nullable(),
  /**
   * Whether quotations / sales orders are posted separately (`settings/sales-posting.ts`). The API
   * always sends it; a missing value means the default (posting required).
   */
  salesPosting: salesPostingSchema.optional(),
  /** The same for the purchase documents (`settings/purchase-posting.ts`). */
  purchasePosting: purchasePostingSchema.optional(),
});
export type SessionCompany = z.infer<typeof sessionCompanySchema>;

/** The user's role. Admin has every permission and can't be restricted. */
export const sessionRoleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  isAdmin: z.boolean(),
});
export type SessionRole = z.infer<typeof sessionRoleSchema>;

/**
 * Answer of signup, login, change password and `GET /auth/session`.
 * `permissions` lists the user's permission keys (`masters.item.create` …, see
 * `core/permissions.ts`); the web app uses them for the menu and buttons, the API checks them on
 * every route. (Defaults keep older answers valid while roles are being added.)
 */
export const sessionResponseSchema = z.object({
  user: sessionUserSchema,
  company: sessionCompanySchema,
  role: sessionRoleSchema.nullable().default(null),
  permissions: z.array(permissionKeySchema).default([]),
  /**
   * The company's subscription now (status, access, trial end, paid until, grace end, seats and
   * seats used), so the web shows the trial / payment-due / expired banners on every screen. The
   * API always sends it. Optional in the contract only so older answers and existing typed
   * fixtures stay valid; the web treats a missing value as "no banner".
   */
  subscription: companySubscriptionSchema.optional(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

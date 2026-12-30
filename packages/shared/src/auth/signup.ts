/**
 * Public sign-up in steps (ERP subscription flow, owner 2026-12-29). Routes under `/api`, public:
 *
 *   POST /auth/signup/start     SignupStartInput     → SignupStarted   sends a 6-digit OTP by email
 *   POST /auth/signup/resend    { token }            → SignupStarted   a new OTP (the old one dies)
 *   POST /auth/signup/verify    { token, otp }       → { verified }    422 otp_invalid
 *   POST /auth/signup/complete  SignupCompleteInput  → 201 session     410 signup_expired
 *
 * Nothing of the organization exists until `complete`: it creates the company, its 14-day trial,
 * its 1 or 2 warehouses and the first user (Admin), then logs in. `token` is a secret the browser
 * keeps for these steps only; the API stores just its SHA-256. OTP goes by EMAIL only (there is no
 * SMS provider: notifications are email only).
 */
import { z } from 'zod';
import { gstinSchema, stateCodeSchema } from '../core/india.js';
import {
  companyNameSchema,
  emailSchema,
  mobileSchema,
  newPasswordSchema,
  personNameSchema,
} from './auth.js';

export const SIGNUP_ROUTES = {
  start: '/auth/signup/start',
  resend: '/auth/signup/resend',
  verify: '/auth/signup/verify',
  complete: '/auth/signup/complete',
} as const;

export const OTP_LENGTH = 6;
export const OTP_VALID_MINUTES = 10;
/** Wrong tries allowed for one OTP; then a new one must be sent. */
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 60;
/** OTP emails one sign-up may send in total (the first one included). */
export const OTP_MAX_SENDS = 5;
/** The whole sign-up must be completed within this time. */
export const SIGNUP_VALID_HOURS = 24;

/** Fixed list, owned by the backend (users pick, never add). */
export const BUSINESS_TYPES = {
  MANUFACTURER: 'Manufacturer',
  WHOLESALER: 'Wholesaler / Distributor',
  RETAILER: 'Retailer',
  TRADER: 'Trader',
  SERVICES: 'Service provider',
  OTHER: 'Other',
} as const;
export type BusinessType = keyof typeof BUSINESS_TYPES;
export const businessTypeSchema = z.enum(
  Object.keys(BUSINESS_TYPES) as [BusinessType, ...BusinessType[]],
  { error: 'Choose the business type.' },
);

export const signupStartSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  mobile: mobileSchema.refine((value) => value !== null, 'Enter your mobile number.'),
  password: newPasswordSchema,
});
export type SignupStartInput = z.input<typeof signupStartSchema>;

const signupTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Start the sign-up again.');

export const signupStartedSchema = z.object({
  token: z.string(),
  email: z.string(),
  otpExpiresAt: z.iso.datetime({ offset: true }),
  resendAfterSeconds: z.int().nonnegative(),
});
export type SignupStarted = z.infer<typeof signupStartedSchema>;

export const signupResendSchema = z.object({ token: signupTokenSchema });

/** The code as typed. Also used by the password reset (`password-reset.ts`). */
export const otpSchema = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${String(OTP_LENGTH)}}$`), `Enter the ${String(OTP_LENGTH)}-digit code.`);

export const signupVerifySchema = z.object({ token: signupTokenSchema, otp: otpSchema });
export type SignupVerifyInput = z.input<typeof signupVerifySchema>;
export const signupVerifiedSchema = z.object({ verified: z.literal(true) });

const warehouseNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the warehouse name.')
  .max(100, 'Name is too long.');

/** The organization, without the token (the form of the last step). */
export const signupOrganizationSchema = z
  .object({
    companyName: companyNameSchema,
    businessType: businessTypeSchema,
    stateCode: stateCodeSchema,
    gstin: gstinSchema.prefault(''),
    /** 1 or 2 warehouses, by name. */
    warehouses: z
      .array(warehouseNameSchema)
      .min(1, 'Add a warehouse.')
      .max(2, 'At most 2 warehouses.'),
  })
  .superRefine((value, ctx) => {
    if (value.gstin !== null && !value.gstin.startsWith(value.stateCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['gstin'],
        message: 'This GSTIN belongs to another state.',
      });
    }
    const [first, second] = value.warehouses;
    if (second !== undefined && first?.toLowerCase() === second.toLowerCase()) {
      ctx.addIssue({
        code: 'custom',
        path: ['warehouses', 1],
        message: 'Use a different name for the second warehouse.',
      });
    }
  });
export type SignupOrganizationInput = z.input<typeof signupOrganizationSchema>;

export const signupCompleteSchema = signupOrganizationSchema.safeExtend({
  token: signupTokenSchema,
});
export type SignupCompleteInput = z.input<typeof signupCompleteSchema>;
export type SignupCompleteValues = z.output<typeof signupCompleteSchema>;

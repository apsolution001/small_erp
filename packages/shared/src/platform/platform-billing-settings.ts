/**
 * The seller printed on every subscription GST invoice (owner 2026-12-29: GST always), saved by the
 * Cipherverse team in the master admin panel. One record for the whole app.
 *
 *   GET /platform/billing-settings   PlatformBillingSettingsAnswer
 *   PUT /platform/billing-settings   PlatformBillingSettingsInput → PlatformBillingSettingsAnswer
 *
 * Until it is saved no subscription payment can be taken, online or by hand: its GST cannot be
 * worked out without the seller's state.
 */
import { z } from 'zod';
import { emailSchema } from '../auth/auth.js';
import { gstinSchema, pincodeSchema, stateCodeSchema } from '../core/india.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_BILLING_SETTINGS_ROUTE = `${PLATFORM_BASE_PATH}/billing-settings`;

/** Service accounting code suggested on the form; the team confirms it with their accountant. */
export const DEFAULT_SUBSCRIPTION_SAC = '997331';

const requiredText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .min(1, message)
    .max(max, `Use at most ${String(max)} characters.`);

export const platformBillingSettingsInputSchema = z
  .object({
    legalName: requiredText(150, 'Enter the registered name.'),
    // pipe, not refine: a missing GSTIN must stop here, before the state check below reads it.
    gstin: gstinSchema.pipe(z.string('Enter the GSTIN.')),
    address: requiredText(250, 'Enter the address.'),
    city: requiredText(80, 'Enter the city.'),
    stateCode: stateCodeSchema,
    pincode: pincodeSchema.refine((value) => value !== null, 'Enter the pincode.'),
    email: emailSchema,
    sacCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit SAC code.'),
  })
  .refine((value) => value.gstin.startsWith(value.stateCode), {
    path: ['gstin'],
    error: 'This GSTIN belongs to another state.',
  });
export type PlatformBillingSettingsInput = z.input<typeof platformBillingSettingsInputSchema>;

export const platformBillingSettingsSchema = z.object({
  legalName: z.string(),
  gstin: z.string(),
  address: z.string(),
  city: z.string(),
  stateCode: z.string(),
  pincode: z.string(),
  email: z.string(),
  sacCode: z.string(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type PlatformBillingSettings = z.infer<typeof platformBillingSettingsSchema>;

export const platformBillingSettingsAnswerSchema = z.object({
  settings: platformBillingSettingsSchema.nullable(),
  /** Whether the three RAZORPAY_* environment variables are set on the server. */
  razorpayConfigured: z.boolean(),
});
export type PlatformBillingSettingsAnswer = z.infer<typeof platformBillingSettingsAnswerSchema>;

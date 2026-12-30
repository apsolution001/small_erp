/**
 * How many emails Small ERP sent for an organization (owner, 2026-12-30: counted per organization and
 * per user, because emails may be charged later). Only emails the mail server accepted are counted,
 * one per address. Counts only: the platform never sees who an organization wrote to.
 *
 *   GET /api/platform/organizations/:id/email-usage   EmailUsageQuery → EmailUsage   'platform'
 *
 * The organization's own emails are kept apart from those Cipherverse sends about the account
 * itself (password codes, subscription), which are not the organization's use. The code of a new
 * sign-up is not counted: there is no organization yet.
 *
 * Months are India months (Asia/Kolkata).
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

/** The organization's own emails → label. */
export const ORGANIZATION_EMAIL_KINDS = {
  INVOICE: 'Invoices',
  PAYMENT_REMINDER: 'Payment reminders',
  LOW_STOCK_ALERT: 'Low-stock alerts',
} as const;
export type OrganizationEmailKind = keyof typeof ORGANIZATION_EMAIL_KINDS;
export const organizationEmailKindSchema = z.enum([
  'INVOICE',
  'PAYMENT_REMINDER',
  'LOW_STOCK_ALERT',
]);

/** Every counted kind: the organization's own, and Cipherverse's to the organization. */
export type EmailUsageKind = OrganizationEmailKind | 'PASSWORD_RESET' | 'BILLING';

/** Months the answer lists, the current one included. */
export const EMAIL_USAGE_MONTHS = 12;

export const EMAIL_USAGE_ROUTE = `${PLATFORM_BASE_PATH}/organizations/:id/email-usage`;

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.');

/** `month` (`2026-12`) picks the month of the per-user counts; the current month without it. */
export const emailUsageQuerySchema = z.object({ month: monthSchema.optional() });
export type EmailUsageQuery = z.input<typeof emailUsageQuerySchema>;

const countSchema = z.int().nonnegative();

export const emailUsageUserSchema = z.object({
  /** Null: sent by the app itself (alerts), not by a user. */
  userId: z.uuid().nullable(),
  name: z.string().nullable(),
  counts: z.object({
    INVOICE: countSchema,
    PAYMENT_REMINDER: countSchema,
    LOW_STOCK_ALERT: countSchema,
  }),
  total: countSchema,
});
export type EmailUsageUser = z.infer<typeof emailUsageUserSchema>;

export const emailUsageMonthSchema = z.object({
  month: monthSchema,
  /** The organization's own emails. */
  organization: countSchema,
  /** Password codes and subscription emails from Cipherverse. */
  cipherverse: countSchema,
});
export type EmailUsageMonth = z.infer<typeof emailUsageMonthSchema>;

export const emailUsageSchema = z.object({
  /** The month `users` is about. */
  month: monthSchema,
  /** The organization's own emails of `month` by sender, most first. */
  users: z.array(emailUsageUserSchema),
  /** The last `EMAIL_USAGE_MONTHS` months, newest first, months without emails included. */
  months: z.array(emailUsageMonthSchema),
});
export type EmailUsage = z.infer<typeof emailUsageSchema>;

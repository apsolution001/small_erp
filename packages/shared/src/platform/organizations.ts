/**
 * Master admin view of organizations (owner decision 2026-12-15): organization details, users
 * (count, list, last login), seats, subscription, payments and RECORD COUNTS only. The platform
 * never shows an organization's business records (no customer, invoice or stock rows).
 *
 * Routes (under `/api`, every one `config.access: 'platform'`):
 *
 *   GET  /platform/organizations                    OrganizationListQuery → OrganizationListResponse
 *   POST /platform/organizations                    OrganizationCreateInput → OrganizationCreateResult (201)
 *   GET  /platform/organizations/:id                → OrganizationDetail
 *   POST /platform/organizations/:id/suspend        OrganizationSuspendInput → CompanySubscription
 *   POST /platform/organizations/:id/unsuspend      → CompanySubscription
 *   POST /platform/organizations/:id/seats          OrganizationSeatsInput → CompanySubscription
 *   POST /platform/organizations/:id/extend         OrganizationExtendInput → CompanySubscription
 *   GET  /platform/organizations/:id/audit          PlatformAuditQuery → PlatformAuditListResponse
 *   GET  /platform/organizations/:id/email-usage    see `platform-email-usage.ts`
 *
 * Free organizations (owner 2026-12-16): the team creates an organization from the panel for a
 * free test or an early customer, with a "free until" date and a number of seats, and NO payment
 * or receipt. Its first user is the Admin, with a temporary password the API returns ONCE and the
 * user must change at the first login. The free period is the same unpaid period as the sign-up
 * trial (`trialKind` FREE instead of TRIAL), with its own status `free`: full access until
 * `trialEndsOn`, then `expired` (read-only at once, no grace); a payment starts a normal paid period
 * exactly like after a trial. `POST …/extend` moves the end of a trial or a free period (reason
 * required), also after it ended as long as the organization never paid
 * (`canExtendUnpaidPeriod`); it is refused for any other status.
 *
 * Payments, the quote, the due list and receipts: `platform-payments.ts`; the dashboard:
 * `platform-dashboard.ts`; the login audit: `platform-login-audit.ts` (all re-exported below, so
 * `@erp/shared` exposes the whole platform contract through this one module).
 *
 * Seats (owner 2026-12-15: more users mid-period are charged pro-rata; fewer users take effect
 * from the next period; no refunds) are changed through payments (see `platform-payments.ts`):
 * more users mid-period is an EXTRA_SEATS payment, fewer users is the next SUBSCRIPTION payment
 * with fewer seats. `POST …/seats` only covers the one change that costs nothing: more users at
 * the same monthly price (4 → 5 users, both ₹400) during a running paid period, or any number of
 * users during a FREE period (nothing is paid then). Every other change is refused with the payment
 * to record instead.
 */
import { z } from 'zod';
import { companyNameSchema, emailSchema, mobileSchema } from '../auth/auth.js';
import { requiredDateSchema } from '../core/documents.js';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import {
  companySubscriptionSchema,
  seatsSchema,
  subscriptionPaymentSchema,
} from '../billing/subscription.js';
import {
  organizationTrialKindSchema,
  subscriptionStatusSchema,
} from '../billing/subscription-status.js';
import { autoRenewalSchema } from '../billing/checkout.js';
import {
  organizationHealthFieldsSchema,
  organizationHealthSchema,
  organizationUsageSchema,
} from './platform-organization-health.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export * from './platform-payments.js';
export * from './platform-dashboard.js';
export * from './platform-activity.js';
export * from './platform-exports.js';
export * from './platform-login-audit.js';
export * from './platform-announcements.js';
export * from './platform-email-settings.js';
export * from './platform-email-usage.js';
export * from './platform-organization-health.js';
export * from './platform-organization-users.js';
export * from './platform-team.js';
export * from './platform-security-alerts.js';
export * from './platform-sessions.js';

export const PLATFORM_ORGANIZATION_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/organizations`,
  /** POST on the list path. */
  create: `${PLATFORM_BASE_PATH}/organizations`,
  detail: `${PLATFORM_BASE_PATH}/organizations/:id`,
  extend: `${PLATFORM_BASE_PATH}/organizations/:id/extend`,
  suspend: `${PLATFORM_BASE_PATH}/organizations/:id/suspend`,
  unsuspend: `${PLATFORM_BASE_PATH}/organizations/:id/unsuspend`,
  seats: `${PLATFORM_BASE_PATH}/organizations/:id/seats`,
  /** POST, no body → OrganizationDetail. Turns the organization's Razorpay auto-renewal off. */
  cancelAutoRenewal: `${PLATFORM_BASE_PATH}/organizations/:id/auto-renewal/cancel`,
  audit: `${PLATFORM_BASE_PATH}/organizations/:id/audit`,
  payments: `${PLATFORM_BASE_PATH}/organizations/:id/payments`,
  paymentQuote: `${PLATFORM_BASE_PATH}/organizations/:id/payments/quote`,
  cancelPayment: `${PLATFORM_BASE_PATH}/organizations/:id/payments/:paymentId/cancel`,
} as const;

/** `:id` of every organization route. */
export const organizationParamsSchema = z.object({ id: z.uuid() });

export const organizationListQuerySchema = pageQuerySchema([
  'name',
  'createdAt',
  'paidUntil',
  'trialEndsOn',
  'lastUsedAt',
]).extend({
  /** Only organizations in this status (derived status, see `subscriptionStatus`). */
  status: subscriptionStatusSchema.optional(),
  health: organizationHealthSchema.optional(),
});
export type OrganizationListQuery = z.input<typeof organizationListQuerySchema>;

export const organizationListRowSchema = organizationHealthFieldsSchema.extend({
  id: z.uuid(),
  name: z.string(),
  /** Sign-up date and time. */
  createdAt: z.iso.datetime({ offset: true }),
  status: subscriptionStatusSchema,
  /** Seats paid (active users allowed). */
  seats: z.int().min(1),
  activeUsers: z.int().nonnegative(),
  totalUsers: z.int().nonnegative(),
  /** Users online now (`platform-sessions.ts`). */
  usersOnline: z.int().nonnegative(),
  /** TRIAL (sign-up) or FREE (created by the team); `trialEndsOn` is the last day of either. */
  trialKind: organizationTrialKindSchema,
  trialEndsOn: z.iso.date(),
  paidUntil: z.iso.date().nullable(),
  /** The organization's own emails sent this month (India), see `platform-email-usage.ts`. */
  emailsThisMonth: z.int().nonnegative(),
  /** Latest login of any of the organization's users; null when nobody logged in yet. */
  lastLoginAt: z.iso.datetime({ offset: true }).nullable(),
});
export type OrganizationListRow = z.infer<typeof organizationListRowSchema>;

export const organizationListResponseSchema = listResponseSchema(organizationListRowSchema);
export type OrganizationListResponse = z.infer<typeof organizationListResponseSchema>;

/** One user of the organization as the platform sees it (no permissions, no activity). */
export const organizationUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  mobile: z.string().nullable(),
  roleName: z.string(),
  isActive: z.boolean(),
  /** True while the user has a temporary password. */
  mustChangePassword: z.boolean(),
  lastLoginAt: z.iso.datetime({ offset: true }).nullable(),
});
export type OrganizationUser = z.infer<typeof organizationUserSchema>;

/** How many records of one kind the organization has (e.g. `salesInvoices`, "Sales invoices"). */
export const organizationRecordCountSchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.int().nonnegative(),
  /** Of those, added in the last `USAGE_DAYS` days. */
  recent: z.int().nonnegative(),
});
export type OrganizationRecordCount = z.infer<typeof organizationRecordCountSchema>;

/** Payments shown on the detail page; the full history is `GET …/:id/payments` (paged). */
export const ORGANIZATION_DETAIL_PAYMENTS = 50;

export const organizationDetailSchema = z.object({
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    gstin: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    stateCode: z.string().nullable(),
    pincode: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  }),
  /** Its `trialKind` says whether the unpaid period is the sign-up trial or a free period. */
  subscription: companySubscriptionSchema,
  /**
   * The live Razorpay auto-renewal, or the last failed one; null when none. While one is live the
   * team can't change users or record a payment (owner 2026-12-29): turn it off first.
   */
  autoRenewal: autoRenewalSchema.nullable(),
  /** Every user of the organization, by name. */
  users: z.array(organizationUserSchema),
  recordCounts: z.array(organizationRecordCountSchema),
  usage: organizationUsageSchema,
  /** Newest first (received date, then entry time), at most `ORGANIZATION_DETAIL_PAYMENTS`. */
  payments: z.array(subscriptionPaymentSchema),
});
export type OrganizationDetail = z.infer<typeof organizationDetailSchema>;

/** Suspend an organization: nobody in it can log in until it is unsuspended. */
export const organizationSuspendInputSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Enter why the organization is suspended.')
    .max(500, 'Use at most 500 characters.'),
});
export type OrganizationSuspendInput = z.input<typeof organizationSuspendInputSchema>;

/** Set the seat count without a payment (only a change that costs nothing, see the header). */
export const organizationSeatsInputSchema = z.object({ seats: seatsSchema });
export type OrganizationSeatsInput = z.input<typeof organizationSeatsInputSchema>;

/**
 * Create an organization from the panel (owner 2026-12-16). The same organization and first-user
 * fields as the public sign-up (so the same trimming, lower-cased email and
 * mobile rules), without the password: the API generates a temporary one. `freeUntil` must be after
 * today (India); the API checks that, because only it knows "today".
 */
export const organizationCreateInputSchema = z.object({
  companyName: companyNameSchema,
  email: emailSchema,
  mobile: mobileSchema.prefault(''),
  /** The first user (the organization's Admin). */
  name: z.string().trim().min(1, "Enter the admin user's name.").max(100, 'Name is too long.'),
  freeUntil: requiredDateSchema,
  seats: seatsSchema,
});
export type OrganizationCreateInput = z.input<typeof organizationCreateInputSchema>;
export type OrganizationCreateValues = z.output<typeof organizationCreateInputSchema>;

/** The created organization and its Admin's temporary password, returned ONCE (never stored). */
export const organizationCreateResultSchema = z.object({
  organizationId: z.uuid(),
  adminUserId: z.uuid(),
  adminEmail: z.string(),
  /** Shown once to the team member; the Admin must change it at the first login. */
  temporaryPassword: z.string(),
  subscription: companySubscriptionSchema,
});
export type OrganizationCreateResult = z.infer<typeof organizationCreateResultSchema>;

/**
 * Move the end of a trial or a free period to a later day (owner 2026-12-16), with a reason. Also
 * allowed after the period ended for an organization that never paid (`canExtendUnpaidPeriod`):
 * the new last day must then be after today (India), which only the API knows. The screen may
 * offer "+ N days"; the API takes the resulting date, so there is one rule to check.
 */
export const organizationExtendInputSchema = z.object({
  until: requiredDateSchema,
  reason: z
    .string()
    .trim()
    .min(1, 'Enter why the period is extended.')
    .max(500, 'Use at most 500 characters.'),
});
export type OrganizationExtendInput = z.input<typeof organizationExtendInputSchema>;

/** The platform audit trail of one organization: newest first, paged. */
export const platformAuditQuerySchema = pageQuerySchema(['createdAt']).pick({
  page: true,
  pageSize: true,
});
export type PlatformAuditQuery = z.input<typeof platformAuditQuerySchema>;

export const platformAuditRowSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  /** The platform user who did it; null for an anonymous or scripted event. */
  actorName: z.string().nullable(),
  /** Machine name, `platform.<thing>.<verb>` (e.g. `platform.organization.suspend`). */
  action: z.string(),
  /** One line a person can read (e.g. "Suspended: unpaid for 2 months"); null when none. */
  summary: z.string().nullable(),
  entityType: z.string().nullable(),
  entityId: z.uuid().nullable(),
  outcome: z.enum(['success', 'denied', 'failed']),
});
export type PlatformAuditRow = z.infer<typeof platformAuditRowSchema>;

export const platformAuditListResponseSchema = listResponseSchema(platformAuditRowSchema);
export type PlatformAuditListResponse = z.infer<typeof platformAuditListResponseSchema>;

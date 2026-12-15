/**
 * Master admin view of organizations (owner decision 2026-12-15): organization details, users
 * (count, list, last login), seats, subscription, payments and RECORD COUNTS only. The platform
 * never shows an organization's business records (no customer, invoice or stock rows).
 *
 * Routes (wave 2, under `/api/platform`): `GET /organizations` (list), `GET /organizations/:id`
 * (detail), `GET /organizations/:id/payments`, `POST /organizations/:id/payments`,
 * `POST /organizations/:id/payments/:paymentId/cancel`. These paths are proposals for the
 * implementers; the schemas below are the contract.
 */
import { z } from 'zod';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import { companySubscriptionSchema, subscriptionPaymentSchema } from '../billing/subscription.js';
import { subscriptionStatusSchema } from '../billing/subscription-status.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_ORGANIZATION_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/organizations`,
  detail: `${PLATFORM_BASE_PATH}/organizations/:id`,
  payments: `${PLATFORM_BASE_PATH}/organizations/:id/payments`,
  cancelPayment: `${PLATFORM_BASE_PATH}/organizations/:id/payments/:paymentId/cancel`,
} as const;

export const organizationListQuerySchema = pageQuerySchema([
  'name',
  'createdAt',
  'paidUntil',
  'trialEndsOn',
]).extend({
  /** Only organizations in this status (derived status, see `subscriptionStatus`). */
  status: subscriptionStatusSchema.optional(),
});
export type OrganizationListQuery = z.input<typeof organizationListQuerySchema>;

export const organizationListRowSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  status: subscriptionStatusSchema,
  seats: z.int().min(1),
  activeUsers: z.int().nonnegative(),
  totalUsers: z.int().nonnegative(),
  trialEndsOn: z.iso.date(),
  paidUntil: z.iso.date().nullable(),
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
  lastLoginAt: z.iso.datetime({ offset: true }).nullable(),
});
export type OrganizationUser = z.infer<typeof organizationUserSchema>;

/** How many records of one kind the organization has (e.g. `salesInvoices`, "Sales invoices"). */
export const organizationRecordCountSchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.int().nonnegative(),
});
export type OrganizationRecordCount = z.infer<typeof organizationRecordCountSchema>;

export const organizationDetailSchema = z.object({
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    gstin: z.string().nullable(),
    city: z.string().nullable(),
    stateCode: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  }),
  subscription: companySubscriptionSchema,
  users: z.array(organizationUserSchema),
  recordCounts: z.array(organizationRecordCountSchema),
  /** Newest first. */
  payments: z.array(subscriptionPaymentSchema),
});
export type OrganizationDetail = z.infer<typeof organizationDetailSchema>;

/**
 * Master admin dashboard (`GET /api/platform/dashboard`, `config.access: 'platform'`): the state of
 * every organization in one answer. Counts only, no business records. Dates are India dates; "the
 * next 7 days" is today and the 6 days after it (`DUE_WINDOW_DAYS`). Whom to follow up is the due
 * list (`GET /api/platform/payments/due`, platform-payments.ts).
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_DASHBOARD_ROUTES = {
  summary: `${PLATFORM_BASE_PATH}/dashboard`,
} as const;

const countSchema = z.int().nonnegative();

export const platformDashboardSchema = z.object({
  /** Today (India) the figures were worked out for. */
  today: z.iso.date(),
  organizations: z.object({
    total: countSchema,
    /** One count per derived subscription status (`subscriptionStatus`). */
    byStatus: z.object({
      trial: countSchema,
      free: countSchema,
      active: countSchema,
      grace: countSchema,
      expired: countSchema,
      suspended: countSchema,
    }),
  }),
  /** Organization users online now (`platform-sessions.ts`), and in how many organizations. */
  usersOnline: z.object({ users: countSchema, organizations: countSchema }),
  /** Organizations nobody used for `AT_RISK_DAYS` days (`platform-organization-health.ts`). */
  atRisk: countSchema,
  /** Seats of organizations whose status is `active` or `grace` (paid for). */
  payingSeats: countSchema,
  /** POSTED (not cancelled) payments received in the current India calendar month. */
  moneyThisMonth: z.object({
    /** `YYYY-MM`. */
    month: z.string(),
    amount: z.string(),
    payments: countSchema,
  }),
  /** Paid organizations whose `paidUntil` falls in the next 7 days, plus those in grace. */
  dueInSevenDays: countSchema,
  /** Organizations in a sign-up trial (`trial`) whose `trialEndsOn` falls in the next 7 days. */
  trialsEndingInSevenDays: countSchema,
  /** Organizations in a free period (`free`) whose `trialEndsOn` falls in the next 7 days. */
  freeEndingInSevenDays: countSchema,
});
export type PlatformDashboard = z.infer<typeof platformDashboardSchema>;

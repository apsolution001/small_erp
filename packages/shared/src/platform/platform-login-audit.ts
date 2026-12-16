/**
 * Master admin login audit (owner 2026-12-16, SecondBrain `projects/SmallERP/active/
 * admin-panel-upgrade` A1): every login attempt of every organization's users, plus the
 * Cipherverse team's own logins. Routes, under `/api`, every one `config.access: 'platform'`:
 *
 *   GET /platform/login-audit           PlatformLoginAuditQuery → PlatformLoginAuditListResponse
 *   GET /platform/login-audit/summary   PlatformLoginAuditSummaryQuery → PlatformLoginAuditSummary
 *
 * Auth events only (counts-only rule of the master admin: login events are auth data, not business
 * records). From a row's details only the refusal reason and the typed email are returned.
 *
 * Events and how they are shown:
 *   auth.login.success, auth.signup, platform.auth.login.success   → success
 *   auth.login.failed, platform.auth.login.failed                  → failed (+ reason)
 *   auth.lockout.engaged, platform.auth.lockout.engaged            → locked (lockout engaged; by
 *                                                                    logins, or by wrong current
 *                                                                    passwords on password change)
 *   auth.logout, platform.auth.logout                              → logout
 *
 * Days are India days (Asia/Kolkata). Without `from` / `to` the list covers the last 7 days
 * (today and the 6 days before); the answer echoes the range it used.
 */
import { z } from 'zod';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_LOGIN_AUDIT_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/login-audit`,
  summary: `${PLATFORM_BASE_PATH}/login-audit/summary`,
} as const;

/** Days the list covers when no date range is given (today included). */
export const LOGIN_AUDIT_DEFAULT_DAYS = 7;

/** Results a list can be filtered by. */
export const LOGIN_AUDIT_RESULT_FILTERS = {
  success: 'Successful',
  failed: 'Failed',
  locked: 'Locked',
} as const;
export const loginAuditResultFilterSchema = z.enum(['success', 'failed', 'locked']);
export type LoginAuditResultFilter = z.infer<typeof loginAuditResultFilterSchema>;

/** Result of one row: the filters above plus logouts. */
export const LOGIN_AUDIT_RESULTS = {
  ...LOGIN_AUDIT_RESULT_FILTERS,
  logout: 'Logged out',
} as const;
export const loginAuditResultSchema = z.enum(['success', 'failed', 'locked', 'logout']);
export type LoginAuditResult = z.infer<typeof loginAuditResultSchema>;

/** Whose logins: an organization's users or the Cipherverse team. */
export const LOGIN_AUDIT_SOURCES = {
  all: 'All',
  organization: 'Organizations',
  team: 'Team',
} as const;
export const loginAuditSourceFilterSchema = z.enum(['all', 'organization', 'team']);
export type LoginAuditSourceFilter = z.infer<typeof loginAuditSourceFilterSchema>;
export const loginAuditSourceSchema = z.enum(['organization', 'team']);
export type LoginAuditSource = z.infer<typeof loginAuditSourceSchema>;

/**
 * Why a login was refused (`changes.reason` of the auth rows), plus `password_change_failed`: the
 * reason of a lockout that a wrong CURRENT password on "Change password" engaged (the same
 * per-email lockout as login, core/auth/auth.service.ts).
 */
export const LOGIN_AUDIT_REASONS = {
  wrong_password: 'Wrong password',
  unknown_email: 'Unknown email',
  account_locked: 'Email locked (too many failed attempts)',
  account_disabled: 'User switched off',
  organization_suspended: 'Organization suspended',
  password_change_failed: 'Lockout started (wrong current password on password change)',
} as const;
export const loginAuditReasonSchema = z.enum([
  'wrong_password',
  'unknown_email',
  'account_locked',
  'account_disabled',
  'organization_suspended',
  'password_change_failed',
]);
export type LoginAuditReason = z.infer<typeof loginAuditReasonSchema>;

const MAX_SEARCH = 200;
const MAX_IP = 100;

/**
 * The list: newest first, paged like the other platform lists. Filters:
 * - `from` / `to`: India dates, both inclusive (default: the last 7 days);
 * - `companyId`: one organization (team rows never match);
 * - `result`: success | failed | locked (logouts show only without this filter);
 * - `search`: part of the user's name, the user's email or the typed email;
 * - `ip`: part of the IP address;
 * - `source`: all (default) | organization | team.
 */
export const platformLoginAuditQuerySchema = pageQuerySchema(['createdAt'])
  .pick({ page: true, pageSize: true })
  .extend({
    from: z.iso.date('Enter a valid date.').optional(),
    to: z.iso.date('Enter a valid date.').optional(),
    companyId: z.uuid().optional(),
    result: loginAuditResultFilterSchema.optional(),
    search: z
      .string()
      .trim()
      .max(MAX_SEARCH, `Use at most ${String(MAX_SEARCH)} characters.`)
      .optional(),
    ip: z
      .string()
      .trim()
      .max(MAX_IP, `Use at most ${String(MAX_IP)} characters.`)
      .optional(),
    source: loginAuditSourceFilterSchema.default('all'),
  })
  .refine((query) => query.from === undefined || query.to === undefined || query.from <= query.to, {
    path: ['to'],
    error: 'The end date must be on or after the start date.',
  });
export type PlatformLoginAuditQuery = z.input<typeof platformLoginAuditQuerySchema>;

export const platformLoginAuditRowSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  source: loginAuditSourceSchema,
  /** The user's organization; null for team rows and for an email that matches no account. */
  organization: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The account the event belongs to; null when the email matched no account. */
  user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }).nullable(),
  /** The email as typed on a refused login; null on other events and on rows before 2026-12-16. */
  typedEmail: z.string().nullable(),
  result: loginAuditResultSchema,
  /**
   * Why a login was refused (`failed` rows). On a `locked` row only `password_change_failed` (the
   * lockout came from "Change password", not from logins); a login lockout repeats its failed
   * attempt's reason, so it is null there. Null for every other result.
   */
  reason: loginAuditReasonSchema.nullable(),
  /** One line a person can read, e.g. "Wrong password" or "Logged in". */
  reasonLabel: z.string(),
  ip: z.string().nullable(),
  /** The browser, system and kind of device, e.g. "Chrome on Windows · desktop". */
  device: z.string().nullable(),
});
export type PlatformLoginAuditRow = z.infer<typeof platformLoginAuditRowSchema>;

export const platformLoginAuditListResponseSchema = listResponseSchema(
  platformLoginAuditRowSchema,
).extend({
  /** The date range used (India dates, both inclusive). */
  from: z.iso.date(),
  to: z.iso.date(),
});
export type PlatformLoginAuditListResponse = z.infer<typeof platformLoginAuditListResponseSchema>;

/** The summary follows only the source filter; every other list filter is ignored. */
export const platformLoginAuditSummaryQuerySchema = z.object({
  source: loginAuditSourceFilterSchema.default('all'),
});
export type PlatformLoginAuditSummaryQuery = z.input<typeof platformLoginAuditSummaryQuerySchema>;

const countSchema = z.int().nonnegative();

/**
 * Counts of one period. `total` = login attempts (`success` + `failed`); `locked` = lockouts that
 * engaged (each one also comes with its failed attempt, so it is not added to `total`).
 */
export const loginAuditCountsSchema = z.object({
  total: countSchema,
  success: countSchema,
  failed: countSchema,
  locked: countSchema,
});
export type LoginAuditCounts = z.infer<typeof loginAuditCountsSchema>;

export const platformLoginAuditSummarySchema = z.object({
  /** Today (India): the day every period ends on. */
  asOf: z.iso.date(),
  /** Since midnight today (India). */
  today: loginAuditCountsSchema,
  /** Today and the 6 days before. */
  last7Days: loginAuditCountsSchema,
  /** Today and the 29 days before. */
  last30Days: loginAuditCountsSchema,
});
export type PlatformLoginAuditSummary = z.infer<typeof platformLoginAuditSummarySchema>;

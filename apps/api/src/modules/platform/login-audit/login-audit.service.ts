/**
 * Master admin login audit (contract: `@erp/shared` platform/platform-login-audit.ts): the date
 * range defaults, the summary periods (India days, from the request's one instant) and turning a
 * database row into the contract row (readable label, device text). Queries: login-audit.repo.ts.
 */
import {
  addDaysIso,
  LOGIN_AUDIT_DEFAULT_DAYS,
  LOGIN_AUDIT_REASONS,
  loginAuditReasonSchema,
  type LoginAuditCounts,
  type LoginAuditSourceFilter,
  type PlatformLoginAuditListResponse,
  type PlatformLoginAuditRow,
  type PlatformLoginAuditSummary,
  type platformLoginAuditQuerySchema,
} from '@erp/shared';
import type { z } from 'zod';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { describeDevice } from './device.js';
import {
  listLoginEvents,
  summarizeLoginEvents,
  type LoginCounts,
  type LoginEventFilter,
  type LoginEventRow,
} from './login-audit.repo.js';

type ListQuery = z.output<typeof platformLoginAuditQuerySchema>;

/** Label of a row that is not a refused login (or one without a known reason). */
const EVENT_LABELS = {
  login: 'Logged in',
  signup: 'Signed up (new organization)',
  failed: 'Login refused',
  locked: 'Lockout started (too many failed attempts)',
  logout: 'Logged out',
} as const;

/** The list's date range: given dates, else the last 7 days ending today (or ending on `to`). */
export function loginAuditRange(
  query: Pick<ListQuery, 'from' | 'to'>,
  today: string,
): { from: string; to: string } {
  const to = query.to ?? today;
  const from = query.from ?? addDaysIso(to, -(LOGIN_AUDIT_DEFAULT_DAYS - 1));
  return { from, to };
}

/** Blank after trimming = no filter. */
function presentText(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

function reasonLabelOf(row: LoginEventRow, reason: PlatformLoginAuditRow['reason']): string {
  switch (row.result) {
    case 'success':
      return row.action === 'auth.signup' ? EVENT_LABELS.signup : EVENT_LABELS.login;
    case 'failed':
      return reason === null ? EVENT_LABELS.failed : LOGIN_AUDIT_REASONS[reason];
    case 'locked':
      return reason === null ? EVENT_LABELS.locked : LOGIN_AUDIT_REASONS[reason];
    case 'logout':
      return EVENT_LABELS.logout;
  }
}

/**
 * The reason told for a row: a refused login's reason; on a lockout only `password_change_failed`
 * (a login lockout repeats its failed attempt's reason, which that attempt's row already tells).
 */
function shownReason(row: LoginEventRow): PlatformLoginAuditRow['reason'] {
  const parsed = loginAuditReasonSchema.safeParse(row.reason);
  if (!parsed.success) return null;
  if (row.result === 'failed') return parsed.data;
  if (row.result === 'locked' && parsed.data === 'password_change_failed') return parsed.data;
  return null;
}

/** A database row as the contract row. Only `reason` and `email` of the row's details are used. */
export function toLoginAuditRow(row: LoginEventRow): PlatformLoginAuditRow {
  const reason = shownReason(row);
  const typedEmail = row.typed_email === null || row.typed_email === '' ? null : row.typed_email;
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    source: row.source,
    organization:
      row.org_id === null || row.org_name === null ? null : { id: row.org_id, name: row.org_name },
    user:
      row.user_id === null || row.user_name === null || row.user_email === null
        ? null
        : { id: row.user_id, name: row.user_name, email: row.user_email },
    typedEmail: row.result === 'failed' || row.result === 'locked' ? typedEmail : null,
    result: row.result,
    reason,
    reasonLabel: reasonLabelOf(row, reason),
    ip: row.ip,
    device: describeDevice(row.user_agent),
  };
}

/** One page of login events, newest first, with the date range used. */
export async function listLoginAudit(
  ctx: PlatformServiceContext,
  query: ListQuery,
): Promise<PlatformLoginAuditListResponse> {
  const range = loginAuditRange(query, ctx.today);
  const filter: LoginEventFilter = {
    ...range,
    companyId: query.companyId,
    result: query.result,
    search: presentText(query.search),
    ip: presentText(query.ip),
    source: query.source,
  };
  const page = await listLoginEvents(ctx.db, filter, {
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  });
  return {
    items: page.rows.map(toLoginAuditRow),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    ...range,
  };
}

function withTotal(counts: LoginCounts): LoginAuditCounts {
  return { total: counts.success + counts.failed, ...counts };
}

/**
 * Today, the last 7 and the last 30 days (India days, today included in each), every period ending
 * at the request's instant `ctx.now` (exclusive).
 */
export async function summarizeLoginAudit(
  ctx: PlatformServiceContext,
  source: LoginAuditSourceFilter,
): Promise<PlatformLoginAuditSummary> {
  const counts = await summarizeLoginEvents(ctx.db, source, {
    today: ctx.today,
    last7Days: addDaysIso(ctx.today, -6),
    last30Days: addDaysIso(ctx.today, -29),
    now: ctx.now,
  });
  return {
    asOf: ctx.today,
    today: withTotal(counts.today),
    last7Days: withTotal(counts.last7Days),
    last30Days: withTotal(counts.last30Days),
  };
}

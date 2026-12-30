/**
 * Login audit queries for the master admin: auth events of every organization (`audit_log`) and of
 * the Cipherverse team (`platform_audit_log`), combined with UNION ALL so filtering, ordering and
 * paging happen in the database.
 *
 * How the organization rows are readable: `audit_log` has FORCE RLS, and migration 0039 adds the
 * policy `audit_log_platform_auth_read` (API connection only, `action LIKE 'auth.%'`). These queries
 * therefore run on the API's own connection (`app.db`), NEVER inside `withTenant` / `readTenant`
 * (the tenant role sees one organization only). Every organization query repeats the literal
 * `action LIKE 'auth.%'` itself: it is the first safety net (the policy is the second), and as a
 * literal it lets PostgreSQL use the partial index `audit_log_auth_created_idx`.
 *
 * Joins: `companies`, `user` and `platform_users` have no RLS (global / platform tables). The
 * account of an event is the actor (`user_id`), or for a refused login of a known account the
 * target (`entity_type = 'user'`, the actor being anonymous); the same for team rows.
 *
 * From `changes` only `reason` and `email` are read (the master admin's counts-only rule allows
 * auth data, never business records). Every request value is a bound parameter (drizzle `sql`);
 * the only text written into the SQL is fixed constants of this file.
 */
import type { LoginAuditResult, LoginAuditResultFilter, LoginAuditSource } from '@erp/shared';
import { and, eq, ilike, inArray, lt, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { escapeLike } from '../../../core/list/list-page.js';
import type { Db } from '../../../db/client.js';
import {
  auditLog,
  companies,
  platformAuditLog,
  platformUsers,
  user,
} from '../../../db/schema/index.js';

/**
 * List dates and summary periods are India days. Written into the SQL as a constant (it is never
 * user input), so `AT TIME ZONE` gets a plain text literal.
 */
const INDIA_TIME_ZONE = sql.raw("'Asia/Kolkata'");

type ActionsByResult = Readonly<Record<LoginAuditResult, readonly string[]>>;

/** Organization auth events shown, by result (names written in core/auth/auth.service.ts). */
export const ORGANIZATION_LOGIN_ACTIONS: ActionsByResult = {
  // Signing up starts the first Admin's session without a separate login row.
  success: ['auth.login.success', 'auth.signup'],
  failed: ['auth.login.failed'],
  locked: ['auth.lockout.engaged'],
  logout: ['auth.logout'],
};

/** Team auth events shown, by result (core/platform/platform-auth.service.ts). */
export const TEAM_LOGIN_ACTIONS: ActionsByResult = {
  success: ['platform.auth.login.success'],
  failed: ['platform.auth.login.failed'],
  locked: ['platform.auth.lockout.engaged'],
  logout: ['platform.auth.logout'],
};

const RESULTS: readonly LoginAuditResult[] = ['success', 'failed', 'locked', 'logout'];

/** The list's filters, already defaulted (dates are India dates, both inclusive). */
export interface LoginEventFilter {
  from: string;
  to: string;
  companyId?: string | undefined;
  result?: LoginAuditResultFilter | undefined;
  /** Trimmed, non-empty. */
  search?: string | undefined;
  /** Trimmed, non-empty. */
  ip?: string | undefined;
  source: 'all' | LoginAuditSource;
}

/** One row as the database returns it (snake_case, raw text). */
export interface LoginEventRow extends Record<string, unknown> {
  id: string;
  created_at: string;
  source: LoginAuditSource;
  action: string;
  result: LoginAuditResult;
  org_id: string | null;
  org_name: string | null;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  typed_email: string | null;
  reason: string | null;
  ip: string | null;
  user_agent: string | null;
}

/** Counts of one period (see `loginAuditCountsSchema`). */
export interface LoginCounts {
  success: number;
  failed: number;
  locked: number;
}

/** The literal predicate of the policy and the partial index (never a parameter). */
export const ORGANIZATION_AUTH_ONLY = sql`${auditLog.action} like 'auth.%'`;

/** Midnight (India) at the start of `day` (`YYYY-MM-DD`), as a timestamptz expression. */
export function indiaDayStart(day: string): SQL {
  return sql`((${day}::date)::timestamp at time zone ${INDIA_TIME_ZONE})`;
}

/** Midnight (India) at the end of `day`: the exclusive upper bound of that day. */
export function indiaDayEnd(day: string): SQL {
  return sql`((${day}::date + 1)::timestamp at time zone ${INDIA_TIME_ZONE})`;
}

/** `%text%` for ILIKE with `%`, `_` and `\` matched literally. */
function containsPattern(text: string): string {
  return `%${escapeLike(text)}%`;
}

function actionsFor(table: ActionsByResult, result: LoginAuditResult | undefined): string[] {
  return result === undefined ? RESULTS.flatMap((r) => table[r]) : [...table[result]];
}

/** `case when action in (…) then 'success' … end` for one trail. */
function resultCase(action: AnyColumn, table: ActionsByResult): SQL {
  const branches = RESULTS.map(
    (result) => sql`when ${inArray(action, [...table[result]])} then ${result}::text`,
  );
  return sql`(case ${sql.join(branches, sql` `)} end)`;
}

/** The organization branch: `null` when the filter excludes organization rows. */
function organizationEvents(filter: LoginEventFilter): SQL | null {
  if (filter.source === 'team') return null;
  const typedEmail = sql`(${auditLog.changes} ->> 'email')`;
  const accountId = sql`coalesce(${auditLog.userId}, case when ${auditLog.entityType} = 'user' then ${auditLog.entityId} end)`;
  const pattern = filter.search === undefined ? null : containsPattern(filter.search);
  const where = and(
    ORGANIZATION_AUTH_ONLY,
    inArray(auditLog.action, actionsFor(ORGANIZATION_LOGIN_ACTIONS, filter.result)),
    sql`${auditLog.createdAt} >= ${indiaDayStart(filter.from)}`,
    sql`${auditLog.createdAt} < ${indiaDayEnd(filter.to)}`,
    filter.companyId === undefined ? undefined : eq(auditLog.companyId, filter.companyId),
    filter.ip === undefined ? undefined : ilike(auditLog.ip, containsPattern(filter.ip)),
    pattern === null
      ? undefined
      : or(ilike(user.name, pattern), ilike(user.email, pattern), ilike(typedEmail, pattern)),
  );
  return sql`
    select ${auditLog.id} as id, ${auditLog.createdAt} as created_at,
           'organization'::text as source, ${auditLog.action} as action,
           ${resultCase(auditLog.action, ORGANIZATION_LOGIN_ACTIONS)} as result,
           ${auditLog.companyId} as org_id, ${companies.name} as org_name,
           ${user.id} as user_id, ${user.name} as user_name, ${user.email} as user_email,
           ${typedEmail} as typed_email, (${auditLog.changes} ->> 'reason') as reason,
           ${auditLog.ip} as ip, ${auditLog.userAgent} as user_agent
    from ${auditLog}
    left join ${companies} on ${companies.id} = ${auditLog.companyId}
    left join ${user} on ${user.id} = ${accountId}
    where ${where}`;
}

/** The team branch: `null` when the filter excludes team rows (incl. an organization filter). */
function teamEvents(filter: LoginEventFilter): SQL | null {
  if (filter.source === 'organization' || filter.companyId !== undefined) return null;
  const typedEmail = sql`(${platformAuditLog.changes} ->> 'email')`;
  const accountId = sql`coalesce(${platformAuditLog.platformUserId}, case when ${platformAuditLog.entityType} = 'platform_user' then ${platformAuditLog.entityId} end)`;
  const pattern = filter.search === undefined ? null : containsPattern(filter.search);
  const where = and(
    inArray(platformAuditLog.action, actionsFor(TEAM_LOGIN_ACTIONS, filter.result)),
    sql`${platformAuditLog.createdAt} >= ${indiaDayStart(filter.from)}`,
    sql`${platformAuditLog.createdAt} < ${indiaDayEnd(filter.to)}`,
    filter.ip === undefined ? undefined : ilike(platformAuditLog.ip, containsPattern(filter.ip)),
    pattern === null
      ? undefined
      : or(
          ilike(platformUsers.name, pattern),
          ilike(platformUsers.email, pattern),
          ilike(typedEmail, pattern),
        ),
  );
  return sql`
    select ${platformAuditLog.id} as id, ${platformAuditLog.createdAt} as created_at,
           'team'::text as source, ${platformAuditLog.action} as action,
           ${resultCase(platformAuditLog.action, TEAM_LOGIN_ACTIONS)} as result,
           null::uuid as org_id, null::text as org_name,
           ${platformUsers.id} as user_id, ${platformUsers.name} as user_name,
           ${platformUsers.email} as user_email,
           ${typedEmail} as typed_email, (${platformAuditLog.changes} ->> 'reason') as reason,
           ${platformAuditLog.ip} as ip, ${platformAuditLog.userAgent} as user_agent
    from ${platformAuditLog}
    left join ${platformUsers} on ${platformUsers.id} = ${accountId}
    where ${where}`;
}

/** Both branches as one UNION ALL; null when the filter leaves none. */
function loginEvents(filter: LoginEventFilter): SQL | null {
  const branches = [organizationEvents(filter), teamEvents(filter)].filter(
    (branch): branch is SQL => branch !== null,
  );
  if (branches.length === 0) return null;
  return sql.join(branches, sql` union all `);
}

/** One page of login events, newest first (`id` breaks ties, so pages never overlap). */
export async function listLoginEvents(
  db: Db,
  filter: LoginEventFilter,
  page: { limit: number; offset: number },
): Promise<{ rows: LoginEventRow[]; total: number }> {
  const events = loginEvents(filter);
  if (events === null) return { rows: [], total: 0 };
  const [rows, counted] = await Promise.all([
    db.execute<LoginEventRow>(sql`
      select e.id::text as id,
             to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
             e.source, e.action, e.result, e.org_id::text as org_id, e.org_name,
             e.user_id::text as user_id, e.user_name, e.user_email, e.typed_email, e.reason,
             e.ip, e.user_agent
      from (${events}) e
      order by e.created_at desc, e.id desc
      limit ${page.limit} offset ${page.offset}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from (${events}) e`),
  ]);
  return { rows: [...rows], total: counted[0]?.n ?? 0 };
}

/**
 * Days the summary periods start on (India dates), and `now`: the request's one instant, the
 * exclusive end of every period. Rows at or after `now` (a fixed or past `now`, clock skew between
 * the API and the database) are never counted.
 */
export interface SummaryPeriods {
  today: string;
  last7Days: string;
  last30Days: string;
  now: Date;
}

type Period = Exclude<keyof SummaryPeriods, 'now'>;
const PERIODS: readonly Period[] = ['today', 'last7Days', 'last30Days'];
const COUNTED: readonly (keyof LoginCounts)[] = ['success', 'failed', 'locked'];

/** Output column of one count, e.g. `last7Days_failed` (fixed names, never user input). */
function countColumn(period: Period, result: keyof LoginCounts): string {
  return `${period}_${result}`;
}

/**
 * Successful, failed and locked events of the three periods, in ONE scan of the last 30 days up
 * to `periods.now` (exclusive). Only the `source` filter applies; logouts are not counted.
 */
export async function summarizeLoginEvents(
  db: Db,
  source: 'all' | LoginAuditSource,
  periods: SummaryPeriods,
): Promise<Record<Period, LoginCounts>> {
  const since = indiaDayStart(periods.last30Days);
  const branches: SQL[] = [];
  if (source !== 'team') {
    branches.push(sql`
      select ${auditLog.createdAt} as created_at,
             ${resultCase(auditLog.action, ORGANIZATION_LOGIN_ACTIONS)} as result
      from ${auditLog}
      where ${and(
        ORGANIZATION_AUTH_ONLY,
        inArray(
          auditLog.action,
          COUNTED.flatMap((result) => ORGANIZATION_LOGIN_ACTIONS[result]),
        ),
        sql`${auditLog.createdAt} >= ${since}`,
        lt(auditLog.createdAt, periods.now),
      )}`);
  }
  if (source !== 'organization') {
    branches.push(sql`
      select ${platformAuditLog.createdAt} as created_at,
             ${resultCase(platformAuditLog.action, TEAM_LOGIN_ACTIONS)} as result
      from ${platformAuditLog}
      where ${and(
        inArray(
          platformAuditLog.action,
          COUNTED.flatMap((result) => TEAM_LOGIN_ACTIONS[result]),
        ),
        sql`${platformAuditLog.createdAt} >= ${since}`,
        lt(platformAuditLog.createdAt, periods.now),
      )}`);
  }
  const columns = PERIODS.flatMap((period) =>
    COUNTED.map(
      (result) =>
        sql`(count(*) filter (where e.result = ${result}::text and e.created_at >= ${indiaDayStart(periods[period])}))::int as ${sql.identifier(countColumn(period, result))}`,
    ),
  );
  const [row] = await db.execute<Record<string, number>>(sql`
    select ${sql.join(columns, sql`, `)}
    from (${sql.join(branches, sql` union all `)}) e`);
  const countsOf = (period: Period): LoginCounts => ({
    success: row?.[countColumn(period, 'success')] ?? 0,
    failed: row?.[countColumn(period, 'failed')] ?? 0,
    locked: row?.[countColumn(period, 'locked')] ?? 0,
  });
  return {
    today: countsOf('today'),
    last7Days: countsOf('last7Days'),
    last30Days: countsOf('last30Days'),
  };
}

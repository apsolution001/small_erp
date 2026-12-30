/**
 * IP addresses with many failed logins today, organizations and the Cipherverse team together.
 * Runs on the API's own connection like every login audit query: see login-audit.repo.ts for how
 * the organization rows are readable and why `action LIKE 'auth.%'` is repeated here.
 */
import { SECURITY_ALERT_REASONS } from '@erp/shared';
import { and, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { auditLog, platformAuditLog } from '../../../db/schema/index.js';
import { indiaDayEnd, indiaDayStart } from '../platform-common/india-days.js';
import {
  ORGANIZATION_AUTH_ONLY,
  ORGANIZATION_LOGIN_ACTIONS,
  TEAM_LOGIN_ACTIONS,
} from './login-audit.repo.js';

export interface SuspiciousIpRow extends Record<string, unknown> {
  ip: string;
  failed: number;
  emails: number;
  last_at: string;
  total: number;
}

/** Addresses with at least `minFailures` guesses on `day` (India), most failures first. */
export async function findSuspiciousIps(
  db: Db,
  day: string,
  options: { minFailures: number; limit: number },
): Promise<{ rows: SuspiciousIpRow[]; total: number }> {
  const failuresOf = (table: typeof auditLog | typeof platformAuditLog, actions: string[]) =>
    and(
      inArray(table.action, actions),
      isNotNull(table.ip),
      inArray(sql`(${table.changes} ->> 'reason')`, [...SECURITY_ALERT_REASONS]),
      sql`${table.createdAt} >= ${indiaDayStart(day)}`,
      sql`${table.createdAt} < ${indiaDayEnd(day)}`,
    );
  const rows = await db.execute<SuspiciousIpRow>(sql`
    select e.ip, count(*)::int as failed, count(distinct e.email)::int as emails,
           to_char(max(e.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_at,
           (count(*) over ())::int as total
    from (
      select ${auditLog.ip} as ip, (${auditLog.changes} ->> 'emailSha256') as email,
             ${auditLog.createdAt} as created_at
      from ${auditLog}
      where ${and(ORGANIZATION_AUTH_ONLY, failuresOf(auditLog, [...ORGANIZATION_LOGIN_ACTIONS.failed]))}
      union all
      select ${platformAuditLog.ip} as ip, (${platformAuditLog.changes} ->> 'emailSha256') as email,
             ${platformAuditLog.createdAt} as created_at
      from ${platformAuditLog}
      where ${failuresOf(platformAuditLog, [...TEAM_LOGIN_ACTIONS.failed])}
    ) e
    group by e.ip
    having count(*) >= ${options.minFailures}
    order by failed desc, last_at desc, e.ip
    limit ${options.limit}`);
  return { rows: [...rows], total: rows[0]?.total ?? 0 };
}

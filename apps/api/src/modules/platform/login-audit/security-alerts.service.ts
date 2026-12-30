/** Security alerts of today (contract: `@erp/shared` platform/platform-security-alerts.ts). */
import { SECURITY_ALERT_IP_FAILURES, SECURITY_ALERT_ROWS, type SecurityAlerts } from '@erp/shared';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { listLoginEvents } from './login-audit.repo.js';
import { toLoginAuditRow } from './login-audit.service.js';
import { findSuspiciousIps } from './security-alerts.repo.js';

export async function getSecurityAlerts(ctx: PlatformServiceContext): Promise<SecurityAlerts> {
  const { today } = ctx;
  const [ips, lockouts] = await Promise.all([
    findSuspiciousIps(ctx.db, today, {
      minFailures: SECURITY_ALERT_IP_FAILURES,
      limit: SECURITY_ALERT_ROWS,
    }),
    listLoginEvents(
      ctx.db,
      { from: today, to: today, result: 'locked', source: 'all' },
      { limit: SECURITY_ALERT_ROWS, offset: 0 },
    ),
  ]);
  return {
    today,
    ips: {
      total: ips.total,
      items: ips.rows.map((row) => ({
        ip: row.ip,
        failed: row.failed,
        emails: row.emails,
        lastAt: row.last_at,
      })),
    },
    lockouts: { total: lockouts.total, items: lockouts.rows.map(toLoginAuditRow) },
  };
}

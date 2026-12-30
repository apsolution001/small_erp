/**
 * Security alerts of the master admin (SecondBrain `projects/SmallERP/active/admin-panel-upgrade`
 * A2), from the login audit of organizations and the Cipherverse team together, `access: 'platform'`:
 *
 *   GET /platform/login-audit/alerts   → SecurityAlerts
 *
 * Today = the India day. Two alerts:
 * - an IP address with at least `SECURITY_ALERT_IP_FAILURES` failed logins today. Only guesses
 *   count (`SECURITY_ALERT_REASONS`): a right password refused because the user is switched off or
 *   the organization is suspended is no attack;
 * - every lockout that started today.
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';
import { platformLoginAuditRowSchema, type LoginAuditReason } from './platform-login-audit.js';

export const SECURITY_ALERTS_ROUTE = `${PLATFORM_BASE_PATH}/login-audit/alerts`;

/** Failed logins from one IP address in a day that make an alert. */
export const SECURITY_ALERT_IP_FAILURES = 10;

/** Rows returned per alert; the totals count all of them. */
export const SECURITY_ALERT_ROWS = 20;

export const SECURITY_ALERT_REASONS = [
  'wrong_password',
  'unknown_email',
  'account_locked',
] as const satisfies readonly LoginAuditReason[];

const countSchema = z.int().nonnegative();

export const suspiciousIpSchema = z.object({
  ip: z.string(),
  failed: countSchema,
  /** Different emails tried from this address. */
  emails: countSchema,
  lastAt: z.iso.datetime({ offset: true }),
});
export type SuspiciousIp = z.infer<typeof suspiciousIpSchema>;

export const securityAlertsSchema = z.object({
  /** Today (India). */
  today: z.iso.date(),
  /** Most failed logins first. */
  ips: z.object({ total: countSchema, items: z.array(suspiciousIpSchema) }),
  /** Newest first. */
  lockouts: z.object({ total: countSchema, items: z.array(platformLoginAuditRowSchema) }),
});
export type SecurityAlerts = z.infer<typeof securityAlertsSchema>;

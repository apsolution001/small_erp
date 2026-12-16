/**
 * Helpers for the login audit tests (login-audit.test.ts, login-audit-list.test.ts). No test
 * framework imports.
 *
 * Scenario rows are written straight into the audit tables. Organization rows go through the tenant
 * transaction (`withTenant` / `withoutTenant`), as the app writes them, so the inserts pass RLS
 * even when the test database role is not a superuser. Each scenario uses its own dates and its own
 * IP tag (`ipTag`), so scenarios never see each other's rows.
 */
import { randomUUID } from 'node:crypto';
import {
  apiErrorBodySchema,
  platformLoginAuditListResponseSchema,
  type PlatformLoginAuditListResponse,
} from '@erp/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loginAttemptChanges } from '../../../core/audit/audit.js';
import { authUrl, Browser, signUpCompany } from '../../../core/auth/test-support.js';
import { withoutTenant, withTenant } from '../../../core/tenant/with-tenant.js';
import type { Db } from '../../../db/client.js';
import { auditLog, platformAuditLog, type AuditOutcome } from '../../../db/schema/index.js';

export const LOGIN_AUDIT_URL = '/api/platform/login-audit';
export const LOGIN_AUDIT_SUMMARY_URL = '/api/platform/login-audit/summary';

export const CHROME_WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Auth events the list shows (login-audit.repo.ts). */
export const SHOWN_ORGANIZATION_ACTIONS: readonly string[] = [
  'auth.login.success',
  'auth.signup',
  'auth.login.failed',
  'auth.lockout.engaged',
  'auth.logout',
];

/** An instant given as an India date and time. */
export function ist(date: string, time = '12:00:00'): Date {
  return new Date(`${date}T${time}+05:30`);
}

/** The IP prefix of a scenario: an `ip` filter with it matches that scenario's rows only. */
export function ipTag(tag: string): string {
  return `2001:db8:${tag}::`;
}

/** One IP of a scenario. */
export function ipOf(tag: string, n = 1): string {
  return `${ipTag(tag)}${String(n)}`;
}

export function sorted(ids: readonly string[]): string[] {
  return [...ids].sort();
}

export function errorCode(response: LightMyRequestResponse): string {
  return apiErrorBodySchema.parse(response.json()).error.code;
}

/** `changes` of a refused login, exactly as the login flows write it. */
export function refused(reason: string, email: string): Record<string, unknown> {
  return loginAttemptChanges(reason, email);
}

export interface Account {
  companyId: string;
  companyName: string;
  userId: string;
  name: string;
  email: string;
  browser: Browser;
}

/** A new organization signed up through the real route; its first Admin signed in. */
export async function newAccount(
  app: FastifyInstance,
  companyName: string,
  name: string,
): Promise<Account> {
  const browser = new Browser(app);
  const { session, email } = await signUpCompany(browser, { companyName, name });
  return {
    companyId: session.company.id,
    companyName,
    userId: session.user.id,
    name,
    email,
    browser,
  };
}

export interface EventInput {
  action: string;
  at: Date;
  userId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  changes?: Record<string, unknown> | null;
  outcome?: AuditOutcome;
  ip?: string | null;
  userAgent?: string | null;
}

/** One organization audit row (company null = anonymous); returns its id. */
export async function orgEvent(
  db: Db,
  companyId: string | null,
  input: EventInput,
): Promise<string> {
  const id = randomUUID();
  const values = {
    id,
    companyId,
    userId: input.userId ?? null,
    action: input.action,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    changes: input.changes ?? null,
    outcome: input.outcome ?? 'success',
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    createdAt: input.at,
  } satisfies typeof auditLog.$inferInsert;
  if (companyId === null) {
    await withoutTenant(db, async (tx) => {
      await tx.insert(auditLog).values(values);
    });
  } else {
    await withTenant(db, companyId, async (t) => {
      await t.tx.insert(auditLog).values(values);
    });
  }
  return id;
}

/** One team audit row (`platform_audit_log`); returns its id. */
export async function teamEvent(
  db: Db,
  platformUserId: string | null,
  input: EventInput,
): Promise<string> {
  const id = randomUUID();
  await db.insert(platformAuditLog).values({
    id,
    platformUserId,
    action: input.action,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    changes: input.changes ?? null,
    outcome: input.outcome ?? 'success',
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    createdAt: input.at,
  });
  return id;
}

/** `GET /api/platform/login-audit?…` as `browser`; throws unless 200. */
export async function fetchLoginAudit(
  browser: Browser,
  query: Readonly<Record<string, string | number>>,
): Promise<PlatformLoginAuditListResponse> {
  const params = new URLSearchParams(
    Object.entries(query).map(([key, value]): [string, string] => [key, String(value)]),
  );
  const response = await browser.get(`${LOGIN_AUDIT_URL}?${params.toString()}`);
  if (response.statusCode !== 200) {
    throw new Error(`Expected 200, got ${String(response.statusCode)} ${response.body}`);
  }
  return platformLoginAuditListResponseSchema.parse(response.json());
}

export function idsOf(page: PlatformLoginAuditListResponse): string[] {
  return page.items.map((row) => row.id);
}

/** An organization login from a fresh browser (fresh IP), optionally with a user agent. */
export function logInAs(
  app: FastifyInstance,
  email: string,
  password: string,
  userAgent?: string,
): Promise<LightMyRequestResponse> {
  return new Browser(app).request({
    method: 'POST',
    url: authUrl('login'),
    payload: { email, password },
    ...(userAgent === undefined ? {} : { headers: { 'user-agent': userAgent } }),
  });
}

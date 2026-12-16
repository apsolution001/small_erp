/**
 * Master admin login audit on the test database (the list itself: login-audit-list.test.ts):
 *
 * - security: platform session only; only auth events ever come out, even when the search matches
 *   a user with data-change rows; inside a tenant transaction the 0039 policy grants nothing;
 * - every refused login keeps the typed email (owner decision 2026-12-16), through the real login
 *   routes of organizations and of the team;
 * - summary: today / 7 / 30 days at a fixed instant (service level: `buildApp` registers the
 *   platform routes with the real clock, so `contextAt` builds the route's context at a fixed
 *   `now`), and through the route with the real clock.
 *
 * Not covered: the default test database connects as a superuser, which skips RLS, so the policy
 * `audit_log_platform_auth_read` itself (the API role reads ONLY `auth.%` rows of audit_log) cannot
 * be proven here. These tests prove the code's own `action LIKE 'auth.%'` filter, and that the
 * tenant role (`withTenant`, never a superuser) is not granted anything by the policy.
 */
import {
  indiaToday,
  LOGIN_AUDIT_REASONS,
  platformLoginAuditSummarySchema,
  type LoginAuditCounts,
  type PlatformLoginAuditSummary,
} from '@erp/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  emailFingerprint,
  LOGIN_EMAIL_MAX,
  loginAttemptChanges,
} from '../../../core/audit/audit.js';
import { LOGIN_MAX_FAILURES } from '../../../core/auth/login-throttle.js';
import { authUrl, Browser, nextEmail, TEST_PASSWORD } from '../../../core/auth/test-support.js';
import {
  createPlatformTestUser,
  PLATFORM_TEMPORARY_PASSWORD,
  platformAuthUrl,
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, user } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { loginAuditRange, summarizeLoginAudit } from './login-audit.service.js';
import {
  CHROME_WINDOWS_UA,
  errorCode,
  fetchLoginAudit,
  idsOf,
  ipOf,
  ipTag,
  ist,
  LOGIN_AUDIT_SUMMARY_URL,
  LOGIN_AUDIT_URL,
  logInAs,
  newAccount,
  orgEvent,
  refused,
  SHOWN_ORGANIZATION_ACTIONS,
  teamEvent,
  type Account,
  type EventInput,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'platform login audit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: Account;
    let b: Account;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app, { name: 'Audit Team Lead' });
      a = await newAccount(app, 'Login Audit A', 'Asha Loginaudit');
      b = await newAccount(app, 'Login Audit B', 'Bala Loginaudit');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const org = (companyId: string | null, input: EventInput) => orgEvent(tdb.db, companyId, input);
    const list = (query: Record<string, string | number>) => fetchLoginAudit(team.browser, query);
    const login = (email: string, password: string, userAgent?: string) =>
      logInAs(app, email, password, userAgent);

    /** Refused-login rows of `email` (auth rows: readable on the API connection). */
    function refusedRows(action: string, email: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, action), sql`${auditLog.changes} ->> 'email' = ${email}`));
    }

    describe('security', () => {
      it('both routes: 401 without a platform session and with an organization session', async () => {
        for (const url of [LOGIN_AUDIT_URL, LOGIN_AUDIT_SUMMARY_URL]) {
          const anonymous = await app.inject({ method: 'GET', url });
          expect(anonymous.statusCode, url).toBe(401);
          expect((await a.browser.get(url)).statusCode, url).toBe(401);
        }
      });

      it('both routes: 403 while the team member still has to change the password', async () => {
        const fresh = await createPlatformTestUser(tdb.db);
        const browser = new Browser(app);
        const signedIn = await browser.post(platformAuthUrl('login'), {
          email: fresh.email,
          password: PLATFORM_TEMPORARY_PASSWORD,
        });
        expect(signedIn.statusCode).toBe(200);
        for (const url of [LOGIN_AUDIT_URL, LOGIN_AUDIT_SUMMARY_URL]) {
          const response = await browser.get(url);
          expect(response.statusCode, url).toBe(403);
          expect(errorCode(response)).toBe('password_change_required');
        }
      });

      it('only auth events come out, even when the search matches a user with data changes', async () => {
        // A real data change of A's admin, today.
        const uom = await a.browser.post('/api/masters/uoms', {
          code: 'LA',
          name: 'Login audit unit',
          decimals: 0,
        });
        expect(uom.statusCode).toBe(201);
        const dataRows = await withTenant(tdb.db, a.companyId, (t) =>
          t.tx
            .select({ id: auditLog.id })
            .from(auditLog)
            .where(and(eq(auditLog.userId, a.userId), eq(auditLog.action, 'masters.uom.create'))),
        );
        expect(dataRows.length).toBeGreaterThan(0);

        const page = await list({ search: a.email, pageSize: 100 });
        expect(page.total).toBeGreaterThan(0);
        const shown = await withTenant(tdb.db, a.companyId, (t) =>
          t.tx
            .select({ id: auditLog.id, action: auditLog.action })
            .from(auditLog)
            .where(inArray(auditLog.id, idsOf(page))),
        );
        expect(shown).toHaveLength(page.items.length);
        for (const row of shown) expect(SHOWN_ORGANIZATION_ACTIONS).toContain(row.action);
        expect(idsOf(page)).not.toContain(dataRows[0]?.id);

        // Same user, one day: data changes and auth events that are not logins stay out.
        const day = '2029-07-01';
        const tag = 'aa01';
        const loginId = await org(a.companyId, {
          action: 'auth.login.success',
          at: ist(day, '09:00:00'),
          userId: a.userId,
          ip: ipOf(tag),
        });
        for (const action of [
          'masters.uom.create',
          'sales.invoice.post',
          'auth.password.change_failed',
          'auth.password.changed',
          'auth.session.ended',
        ]) {
          await org(a.companyId, {
            action,
            at: ist(day, '10:00:00'),
            userId: a.userId,
            ip: ipOf(tag),
          });
        }
        const oneDay = await list({ from: day, to: day, ip: ipTag(tag), search: a.name });
        expect(idsOf(oneDay)).toEqual([loginId]);
        expect(oneDay.total).toBe(1);
      });

      it('inside withTenant(B), A’s auth rows and the anonymous rows stay invisible', async () => {
        const at = ist('2029-07-02');
        await org(a.companyId, { action: 'auth.login.failed', at, outcome: 'failed' });
        await org(null, {
          action: 'auth.login.failed',
          at,
          outcome: 'failed',
          changes: refused('unknown_email', 'tenant.probe@example.com'),
        });
        const everywhere = await tdb.db
          .select({ companyId: auditLog.companyId })
          .from(auditLog)
          .where(sql`${auditLog.action} like 'auth.%'`);
        expect(everywhere.some((row) => row.companyId === a.companyId)).toBe(true);
        expect(everywhere.some((row) => row.companyId === null)).toBe(true);

        // The platform query's own predicate, run as the tenant role: the 0039 policy is not
        // granted to it, so only B's own auth rows (never A's, never anonymous ones).
        const seen = await withTenant(tdb.db, b.companyId, async (t) => [
          ...(await t.tx.execute<{ company_id: string | null; typed_email: string | null }>(
            sql`select company_id, changes ->> 'email' as typed_email
                from audit_log where action like 'auth.%'`,
          )),
        ]);
        expect(seen.length).toBeGreaterThan(0);
        for (const row of seen) expect(row.company_id).toBe(b.companyId);
        expect(seen.some((row) => row.typed_email === 'tenant.probe@example.com')).toBe(false);
      });
    });

    describe('a refused login keeps the typed email (owner decision 2026-12-16)', () => {
      it('unknown email: no company, the email as typed (normalised by the login schema)', async () => {
        const typed = nextEmail('Ghost.Audit').replace('@example.com', '@Example.COM');
        const stored = typed.toLowerCase();
        expect((await login(typed, 'Wrong-pass-2026', CHROME_WINDOWS_UA)).statusCode).toBe(401);

        const rows = await refusedRows('auth.login.failed', stored);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ companyId: null, userId: null, outcome: 'failed' });
        expect(rows[0]?.changes).toEqual({
          reason: 'unknown_email',
          email: stored,
          emailSha256: emailFingerprint(stored),
        });

        const page = await list({ search: stored, result: 'failed' });
        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({
          source: 'organization',
          organization: null,
          user: null,
          typedEmail: stored,
          result: 'failed',
          reason: 'unknown_email',
          reasonLabel: 'Unknown email',
          device: 'Chrome on Windows · desktop',
        });
      });

      it('wrong password: the account, its organization and the typed email', async () => {
        const x = await newAccount(app, 'Typed Wrong Co', 'Wrong Password User');
        expect((await login(x.email, 'Wrong-pass-2026')).statusCode).toBe(401);
        const rows = await refusedRows('auth.login.failed', x.email);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ companyId: x.companyId, entityId: x.userId });
        expect(rows[0]?.changes).toEqual({
          reason: 'wrong_password',
          email: x.email,
          emailSha256: emailFingerprint(x.email),
        });
        const page = await list({ search: x.email, result: 'failed' });
        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({
          organization: { id: x.companyId, name: x.companyName },
          user: { id: x.userId, name: x.name, email: x.email },
          typedEmail: x.email,
          reason: 'wrong_password',
          reasonLabel: 'Wrong password',
          // light-my-request's own user agent: nothing recognised.
          device: 'Other browser on Other · desktop',
        });
      });

      it('lockout: the lockout row and the refusal while locked both carry the email', async () => {
        const y = await newAccount(app, 'Typed Locked Co', 'Locked User');
        for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
          expect((await login(y.email, `Wrong-pass-${String(i)}`)).statusCode).toBe(401);
        }
        expect(errorCode(await login(y.email, TEST_PASSWORD))).toBe('account_locked');

        const lockouts = await refusedRows('auth.lockout.engaged', y.email);
        expect(lockouts).toHaveLength(1);
        expect(lockouts[0]).toMatchObject({ companyId: y.companyId, entityId: y.userId });
        expect(lockouts[0]?.changes).toMatchObject({
          email: y.email,
          emailSha256: emailFingerprint(y.email),
        });
        const failed = await refusedRows('auth.login.failed', y.email);
        expect(failed).toHaveLength(LOGIN_MAX_FAILURES + 1);
        const reasons = failed.map((row) => (row.changes as { reason?: string } | null)?.reason);
        expect(reasons.filter((r) => r === 'account_locked')).toHaveLength(1);

        const locked = await list({ search: y.email, result: 'locked' });
        expect(locked.items).toHaveLength(1);
        expect(locked.items[0]).toMatchObject({
          result: 'locked',
          reason: null,
          typedEmail: y.email,
          reasonLabel: 'Lockout started (too many failed attempts)',
        });
        const whileLocked = (await list({ search: y.email, result: 'failed' })).items.filter(
          (row) => row.reason === 'account_locked',
        );
        expect(whileLocked).toHaveLength(1);
        expect(whileLocked[0]?.typedEmail).toBe(y.email);
      });

      it('lockout by wrong current passwords on "Change password": its own reason and label', async () => {
        const p = await newAccount(app, 'Change Pw Locked Co', 'Change Pw Locked User');
        for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
          const wrong = await p.browser.post(authUrl('changePassword'), {
            currentPassword: `Wrong-pass-${String(i)}`,
            newPassword: 'Changed-pass-2026',
          });
          expect(wrong.statusCode).toBe(401);
        }

        const lockouts = await tdb.db
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, 'auth.lockout.engaged'), eq(auditLog.entityId, p.userId)));
        expect(lockouts).toHaveLength(1);
        expect(lockouts[0]).toMatchObject({
          companyId: p.companyId,
          userId: p.userId,
          entityType: 'user',
        });
        // The user is known: the reason only, no typed email.
        expect(lockouts[0]?.changes).toEqual({ reason: 'password_change_failed' });

        const locked = await list({ search: p.email, result: 'locked' });
        expect(locked.items).toHaveLength(1);
        expect(locked.items[0]).toMatchObject({
          id: lockouts[0]?.id,
          organization: { id: p.companyId, name: p.companyName },
          user: { id: p.userId, name: p.name, email: p.email },
          typedEmail: null,
          result: 'locked',
          reason: 'password_change_failed',
          reasonLabel: LOGIN_AUDIT_REASONS.password_change_failed,
        });
        expect(LOGIN_AUDIT_REASONS.password_change_failed).toBe(
          'Lockout started (wrong current password on password change)',
        );
        // No failed login precedes it: the label is what explains the lockout.
        expect((await list({ search: p.email, result: 'failed' })).items).toHaveLength(0);
      });

      it('switched-off user: refused after the right password, email kept', async () => {
        const z = await newAccount(app, 'Typed Disabled Co', 'Disabled User');
        await tdb.db.update(user).set({ isActive: false }).where(eq(user.id, z.userId));
        expect(errorCode(await login(z.email, TEST_PASSWORD))).toBe('account_disabled');
        const rows = await refusedRows('auth.login.failed', z.email);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ companyId: z.companyId, outcome: 'denied' });
        expect(rows[0]?.changes).toEqual({
          reason: 'account_disabled',
          email: z.email,
          emailSha256: emailFingerprint(z.email),
        });
        const page = await list({ search: z.email, result: 'failed' });
        expect(page.items[0]).toMatchObject({
          reason: 'account_disabled',
          reasonLabel: 'User switched off',
          typedEmail: z.email,
        });
      });

      it('suspended organization: refused after the right password, email kept', async () => {
        const w = await newAccount(app, 'Typed Suspended Co', 'Suspended User');
        const suspended = await team.browser.post(
          `/api/platform/organizations/${w.companyId}/suspend`,
          { reason: 'Login audit test' },
        );
        expect(suspended.statusCode).toBe(200);
        expect(errorCode(await login(w.email, TEST_PASSWORD))).toBe('organization_suspended');
        const rows = await refusedRows('auth.login.failed', w.email);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.changes).toEqual({
          reason: 'organization_suspended',
          email: w.email,
          emailSha256: emailFingerprint(w.email),
        });
        const page = await list({ search: w.email, result: 'failed', companyId: w.companyId });
        expect(page.items[0]).toMatchObject({
          organization: { id: w.companyId, name: w.companyName },
          reason: 'organization_suspended',
          reasonLabel: 'Organization suspended',
          typedEmail: w.email,
        });
      });

      it('team: a wrong password and an unknown email both keep the typed email', async () => {
        const member = await createPlatformTestUser(tdb.db, { name: 'Team Typed Member' });
        const unknown = nextEmail('team-ghost');
        for (const email of [member.email, unknown]) {
          const response = await new Browser(app).post(platformAuthUrl('login'), {
            email,
            password: 'Wrong-pass-2026',
          });
          expect(response.statusCode).toBe(401);
        }
        const page = await list({ source: 'team', result: 'failed', search: member.email });
        expect(page.items).toHaveLength(1);
        expect(page.items[0]).toMatchObject({
          source: 'team',
          organization: null,
          user: { id: member.id, name: member.name, email: member.email },
          typedEmail: member.email,
          reason: 'wrong_password',
        });
        const ghost = await list({ source: 'team', result: 'failed', search: unknown });
        expect(ghost.items).toHaveLength(1);
        expect(ghost.items[0]).toMatchObject({
          user: null,
          typedEmail: unknown,
          reason: 'unknown_email',
        });
      });

      it('a typed email over 320 characters is cut (the login schema stops it earlier)', () => {
        const long = `${'a'.repeat(400)}@example.com`;
        const changes = loginAttemptChanges('unknown_email', `  ${long}  `);
        expect(changes.email).toHaveLength(LOGIN_EMAIL_MAX);
        expect(changes.email).toBe(long.slice(0, LOGIN_EMAIL_MAX));
        expect(changes.emailSha256).toBe(emailFingerprint(long));
        const exact = 'b'.repeat(LOGIN_EMAIL_MAX);
        expect(loginAttemptChanges('unknown_email', exact).email).toBe(exact);
      });
    });

    describe('summary', () => {
      /** The context a platform route builds at `now` (platform-context.ts), for a fixed clock. */
      function contextAt(now: Date): PlatformServiceContext {
        return {
          db: app.db,
          now,
          today: indiaToday(now),
          platformUserId: team.id,
          actor: {
            platformUserId: team.id,
            client: { ip: null, userAgent: null, requestId: null },
          },
        };
      }

      // Today = 15 Jun 2030 (India): 7 days from 9 Jun, 30 days from 17 May. No other row of this
      // file is on or after 17 May 2030.
      const NOW = ist('2030-06-15', '23:30:00');

      const counts = (success: number, failed: number, locked: number): LoginAuditCounts => ({
        total: success + failed,
        success,
        failed,
        locked,
      });

      async function summary(source?: string): Promise<PlatformLoginAuditSummary> {
        const query = source === undefined ? '' : `?source=${source}`;
        const response = await team.browser.get(`${LOGIN_AUDIT_SUMMARY_URL}${query}`);
        expect(response.statusCode, response.body).toBe(200);
        return platformLoginAuditSummarySchema.parse(response.json());
      }

      beforeAll(async () => {
        const event = (action: string, at: Date, companyId: string | null = a.companyId) =>
          org(companyId, {
            action,
            at,
            outcome: action === 'auth.login.failed' ? 'failed' : 'success',
            ...(companyId === null
              ? { changes: refused('unknown_email', 'nobody.summary@example.com') }
              : {}),
          });
        // Organizations.
        await event('auth.login.success', ist('2030-06-15', '00:00:00')); // today, first instant
        await event('auth.signup', ist('2030-06-15', '10:00:00')); // today (success)
        await event('auth.login.failed', ist('2030-06-15', '11:00:00')); // today
        await event('auth.lockout.engaged', ist('2030-06-15', '11:00:01')); // today
        await event('auth.login.failed', ist('2030-06-15', '09:00:00'), null); // today, anonymous
        await event('auth.logout', ist('2030-06-15', '12:00:00')); // never counted
        await event('masters.uom.create', ist('2030-06-15', '12:00:00')); // never counted
        await event('auth.password.change_failed', ist('2030-06-15', '12:00:00')); // never counted
        await event('auth.login.failed', ist('2030-06-14', '23:59:59.999')); // 7 + 30
        await event('auth.login.success', ist('2030-06-09', '00:00:00')); // 7 + 30
        await event('auth.login.failed', ist('2030-06-08', '23:59:59')); // 30 only
        await event('auth.lockout.engaged', ist('2030-05-17', '00:00:00')); // 30 only
        await event('auth.login.success', ist('2030-05-16', '23:59:59')); // none
        // Team.
        const teamAt = (action: string, at: Date) =>
          teamEvent(tdb.db, team.id, {
            action,
            at,
            outcome: action.endsWith('failed') ? 'failed' : 'success',
          });
        await teamAt('platform.auth.login.success', ist('2030-06-15', '08:00:00')); // today
        await teamAt('platform.auth.logout', ist('2030-06-15', '09:00:00')); // never counted
        await teamAt('platform.payment.create', ist('2030-06-15', '09:00:00')); // never counted
        await teamAt('platform.auth.login.failed', ist('2030-06-12', '08:00:00')); // 7 + 30
        await teamAt('platform.auth.lockout.engaged', ist('2030-06-12', '08:00:01')); // 7 + 30
        await teamAt('platform.auth.login.success', ist('2030-05-20', '08:00:00')); // 30 only
        // At or after NOW (23:30 IST on the 15th): never counted, though on or after every
        // period's first day (the periods end at `now`, exclusive).
        await event('auth.login.success', NOW); // exactly now: excluded
        await event('auth.lockout.engaged', ist('2030-06-15', '23:45:00'));
        await event('auth.login.failed', ist('2030-06-16', '01:00:00'), null);
        await teamAt('platform.auth.login.success', ist('2030-06-16', '08:00:00'));
        await teamAt('platform.auth.lockout.engaged', ist('2030-07-01', '08:00:00'));
      });

      it('all sources: today, 7 and 30 India days, total = success + failed', async () => {
        expect(await summarizeLoginAudit(contextAt(NOW), 'all')).toEqual({
          asOf: '2030-06-15',
          today: counts(3, 2, 1),
          last7Days: counts(4, 4, 2),
          last30Days: counts(5, 5, 3),
        });
      });

      it('only the source changes the numbers', async () => {
        expect(await summarizeLoginAudit(contextAt(NOW), 'organization')).toEqual({
          asOf: '2030-06-15',
          today: counts(2, 2, 1),
          last7Days: counts(3, 3, 1),
          last30Days: counts(3, 4, 2),
        });
        expect(await summarizeLoginAudit(contextAt(NOW), 'team')).toEqual({
          asOf: '2030-06-15',
          today: counts(1, 0, 0),
          last7Days: counts(1, 1, 1),
          last30Days: counts(2, 1, 1),
        });
      });

      it('rows at or after `now` are never counted (a past `now`, clock skew)', async () => {
        // 11:00:00 IST on the 15th: the failed login at 11:00:00 and the lockout at 11:00:01 are
        // not yet; neither is anything written later that day or on the 16th.
        const morning = ist('2030-06-15', '11:00:00');
        expect(await summarizeLoginAudit(contextAt(morning), 'all')).toEqual({
          asOf: '2030-06-15',
          today: counts(3, 1, 0),
          last7Days: counts(4, 3, 1),
          last30Days: counts(5, 4, 2),
        });
        expect(await summarizeLoginAudit(contextAt(morning), 'organization')).toEqual({
          asOf: '2030-06-15',
          today: counts(2, 1, 0),
          last7Days: counts(3, 2, 0),
          last30Days: counts(3, 3, 1),
        });
        // At the first instant of 17 May: every later row is out, though inside the periods' days.
        expect(await summarizeLoginAudit(contextAt(ist('2030-05-17', '00:00:00')), 'all')).toEqual({
          asOf: '2030-05-17',
          today: counts(0, 0, 0),
          // The 16 May login (23:59:59) only; the 17 May lockout is exactly `now`.
          last7Days: counts(1, 0, 0),
          last30Days: counts(1, 0, 0),
        });
      });

      it('through the route: brute force on an UNKNOWN email is Locked in the list and summary', async () => {
        const ghost = nextEmail('ghost-brute');
        const before = await summary('organization');
        for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
          expect((await login(ghost, `Wrong-pass-${String(i)}`)).statusCode).toBe(401);
        }
        expect(errorCode(await login(ghost, 'Wrong-pass-again'))).toBe('account_locked');

        // One anonymous lockout row, in the same shape as the failed attempts' rows.
        const lockouts = await refusedRows('auth.lockout.engaged', ghost);
        expect(lockouts).toHaveLength(1);
        expect(lockouts[0]).toMatchObject({
          companyId: null,
          userId: null,
          entityType: null,
          entityId: null,
          outcome: 'success',
        });
        expect(lockouts[0]?.changes).toEqual({
          reason: 'unknown_email',
          email: ghost,
          emailSha256: emailFingerprint(ghost),
        });
        const failed = await refusedRows('auth.login.failed', ghost);
        expect(failed).toHaveLength(LOGIN_MAX_FAILURES + 1);

        const locked = await list({ search: ghost, result: 'locked' });
        expect(locked.items).toHaveLength(1);
        expect(locked.items[0]).toMatchObject({
          id: lockouts[0]?.id,
          source: 'organization',
          organization: null,
          user: null,
          typedEmail: ghost,
          result: 'locked',
          reason: null,
          reasonLabel: 'Lockout started (too many failed attempts)',
        });

        const after = await summary('organization');
        // Wrong passwords: LOGIN_MAX_FAILURES failed + 1 refused while locked; one lockout.
        expect(after.today.locked - before.today.locked).toBe(1);
        expect(after.today.failed - before.today.failed).toBe(LOGIN_MAX_FAILURES + 1);
        expect(after.last30Days.locked - before.last30Days.locked).toBe(1);
      });

      it('the day of `now` is its India date (18:30 UTC is already the next day)', async () => {
        const lastInstant = new Date('2030-06-15T18:29:59.999Z'); // 23:59:59.999 IST, the 15th
        expect((await summarizeLoginAudit(contextAt(lastInstant), 'all')).asOf).toBe('2030-06-15');
        expect(indiaToday(new Date('2030-06-14T18:30:00.000Z'))).toBe('2030-06-15');
      });

      it('through the route (real clock): a refused login and a team login move today', async () => {
        const before = {
          all: await summary(),
          org: await summary('organization'),
          team: await summary('team'),
        };
        expect(before.all.asOf).toBe(indiaToday(new Date()));
        // Other list filters are ignored, never refused.
        const ignored = await team.browser.get(
          `${LOGIN_AUDIT_SUMMARY_URL}?source=all&companyId=${a.companyId}&result=failed`,
        );
        expect(ignored.statusCode).toBe(200);

        expect((await login(a.email, 'Wrong-pass-2026')).statusCode).toBe(401);
        await signInPlatformUser(app); // one team login (+ a password change: not counted)

        const after = {
          all: await summary(),
          org: await summary('organization'),
          team: await summary('team'),
        };
        const delta = (x: LoginAuditCounts, y: LoginAuditCounts): LoginAuditCounts => ({
          total: y.total - x.total,
          success: y.success - x.success,
          failed: y.failed - x.failed,
          locked: y.locked - x.locked,
        });
        expect(delta(before.all.today, after.all.today)).toEqual(counts(1, 1, 0));
        expect(delta(before.all.last7Days, after.all.last7Days)).toEqual(counts(1, 1, 0));
        expect(delta(before.all.last30Days, after.all.last30Days)).toEqual(counts(1, 1, 0));
        expect(delta(before.org.today, after.org.today)).toEqual(counts(0, 1, 0));
        expect(delta(before.team.today, after.team.today)).toEqual(counts(1, 0, 0));
      });
    });

    describe('loginAuditRange', () => {
      it('defaults to the 7 days ending today, or ending on `to`', () => {
        expect(loginAuditRange({}, '2026-12-16')).toEqual({ from: '2026-12-10', to: '2026-12-16' });
        expect(loginAuditRange({ to: '2026-03-01' }, '2026-12-16')).toEqual({
          from: '2026-02-23',
          to: '2026-03-01',
        });
        expect(loginAuditRange({ from: '2026-12-01' }, '2026-12-16')).toEqual({
          from: '2026-12-01',
          to: '2026-12-16',
        });
      });
    });
  },
);

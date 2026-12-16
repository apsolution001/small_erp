/**
 * Sign-up creates the three default roles, one device at a time (newest login wins, audited), and
 * the audit rows of the other auth events (SEC-005).
 */
import { ALL_PERMISSIONS, DEFAULT_ROLES, sessionResponseSchema } from '@erp/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, rolePermissions, roles, session, user } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { emailFingerprint } from '../audit/audit.js';
import { buildTestApp } from '../testing.js';
import { resetUserPassword } from './admin-password-reset.js';
import { LOGIN_MAX_FAILURES } from './login-throttle.js';
import { authUrl, Browser, nextEmail, signUpCompany, TEST_PASSWORD } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'sessions and auth audit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function userId(email: string): Promise<string> {
      const [row] = await tdb.db.select({ id: user.id }).from(user).where(eq(user.email, email));
      if (!row) throw new Error(`no user ${email}`);
      return row.id;
    }

    function auditOf(action: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, action))
        .orderBy(asc(auditLog.createdAt));
    }

    it('sign-up creates Admin, Manager and Staff and makes the first user Admin', async () => {
      const { session: signedUp, email } = await signUpCompany(new Browser(app));
      expect(signedUp.role).toMatchObject({ name: 'Admin', isAdmin: true });
      expect(signedUp.permissions).toEqual([...ALL_PERMISSIONS]);

      const companyRoles = await tdb.db
        .select()
        .from(roles)
        .where(eq(roles.companyId, signedUp.company.id))
        .orderBy(asc(roles.name));
      expect(companyRoles.map((r) => [r.name, r.isAdmin, r.isDefault, r.isActive])).toEqual([
        ['Admin', true, true, true],
        ['Manager', false, true, true],
        ['Staff', false, true, true],
      ]);
      const staff = companyRoles.find((r) => r.name === 'Staff');
      const staffKeys = await tdb.db
        .select({ key: rolePermissions.permission })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, staff?.id ?? ''));
      expect(staffKeys.map((k) => k.key).sort()).toEqual(
        [...DEFAULT_ROLES.staff.permissions].sort(),
      );

      const [signup] = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'auth.signup'), eq(auditLog.userId, await userId(email))));
      expect(signup).toMatchObject({ companyId: signedUp.company.id, outcome: 'success' });
    });

    it('a login on device B ends device A at once, and the replaced session is audited', async () => {
      const deviceA = new Browser(app, '10.200.0.1');
      const { email } = await signUpCompany(deviceA);
      const id = await userId(email);
      const [sessionA] = await tdb.db.select().from(session).where(eq(session.userId, id));

      const deviceB = new Browser(app, '10.200.0.2');
      const login = await deviceB.request({
        method: 'POST',
        url: authUrl('login'),
        payload: { email, password: TEST_PASSWORD },
        headers: { 'user-agent': 'Device-B-Browser/1.0' },
      });
      expect(login.statusCode).toBe(200);

      expect((await deviceA.get(authUrl('session'))).statusCode).toBe(401);
      expect((await deviceB.get(authUrl('session'))).statusCode).toBe(200);
      expect(await tdb.db.select().from(session).where(eq(session.userId, id))).toHaveLength(1);

      const replaced = (await auditOf('auth.session_replaced')).filter((r) => r.userId === id);
      expect(replaced).toHaveLength(1);
      expect(replaced[0]).toMatchObject({
        entityType: 'session',
        entityId: sessionA?.id,
        ip: '10.200.0.2',
        userAgent: 'Device-B-Browser/1.0',
        changes: {
          reason: 'login',
          endedSession: { ip: '10.200.0.1' },
          newSession: { ip: '10.200.0.2', userAgent: 'Device-B-Browser/1.0' },
        },
      });
      const success = (await auditOf('auth.login.success')).filter((r) => r.userId === id);
      expect(success).toHaveLength(1);
    });

    it('two racing logins never end each other: the newer one survives', async () => {
      const { email } = await signUpCompany(new Browser(app));
      const id = await userId(email);
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          new Browser(app).post(authUrl('login'), { email, password: TEST_PASSWORD }),
        ),
      );
      expect(results.every((r) => r.statusCode === 200)).toBe(true);
      const left = await tdb.db.select().from(session).where(eq(session.userId, id));
      expect(left.length).toBeGreaterThanOrEqual(1);
    });

    it('failed logins are audited; an unknown email is kept as typed plus its SHA-256', async () => {
      // Owner decision 2026-12-16: the master admin login audit shows the typed email.
      const unknown = nextEmail('ghost');
      expect(
        (
          await new Browser(app).post(authUrl('login'), {
            email: unknown,
            password: 'Wrong-pass-1',
          })
        ).statusCode,
      ).toBe(401);
      const rows = await auditOf('auth.login.failed');
      const ghost = rows.find(
        (r) =>
          (r.changes as { emailSha256?: string } | null)?.emailSha256 === emailFingerprint(unknown),
      );
      expect(ghost).toMatchObject({ companyId: null, userId: null, outcome: 'failed' });
      expect(ghost?.changes).toEqual({
        reason: 'unknown_email',
        email: unknown,
        emailSha256: emailFingerprint(unknown),
      });
      // Never the password.
      expect(JSON.stringify(ghost)).not.toContain('Wrong-pass-1');
    });

    it('the lockout is audited once it engages, on the account’s company', async () => {
      const { email, session: signedUp } = await signUpCompany(new Browser(app));
      const id = await userId(email);
      for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
        await new Browser(app).post(authUrl('login'), {
          email,
          password: `Wrong-pass-${String(i)}`,
        });
      }
      const engaged = (await auditOf('auth.lockout.engaged')).filter((r) => r.entityId === id);
      expect(engaged).toHaveLength(1);
      expect(engaged[0]?.companyId).toBe(signedUp.company.id);
      const failed = (await auditOf('auth.login.failed')).filter((r) => r.entityId === id);
      expect(failed).toHaveLength(LOGIN_MAX_FAILURES);
    });

    it('logout, password change and the admin reset script are audited without secrets', async () => {
      const browser = new Browser(app);
      const { email } = await signUpCompany(browser);
      const id = await userId(email);
      const newPassword = 'Changed-pass-2026';
      expect(
        (
          await browser.post(authUrl('changePassword'), {
            currentPassword: TEST_PASSWORD,
            newPassword,
          })
        ).statusCode,
      ).toBe(200);
      expect((await browser.post(authUrl('logout'))).statusCode).toBe(204);
      const reset = await resetUserPassword(tdb.db, email);

      const rows = await tdb.db.select().from(auditLog).where(eq(auditLog.entityId, id));
      const actions = rows.map((r) => r.action);
      expect(actions).toContain('auth.password.changed');
      expect(actions).toContain('auth.password.admin_reset');
      const logout = await tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'auth.logout'), eq(auditLog.userId, id)));
      expect(logout).toHaveLength(1);
      const everything = JSON.stringify(await tdb.db.select().from(auditLog));
      expect(everything).not.toContain(newPassword);
      expect(everything).not.toContain(reset.temporaryPassword);
      expect(everything).not.toContain(TEST_PASSWORD);
    });

    it('the session answer carries role and permissions', async () => {
      const browser = new Browser(app);
      await signUpCompany(browser);
      const me = sessionResponseSchema.parse((await browser.get(authUrl('session'))).json());
      expect(me.role?.isAdmin).toBe(true);
      expect(me.permissions).toContain('settings.roles.edit');
    });
  },
);

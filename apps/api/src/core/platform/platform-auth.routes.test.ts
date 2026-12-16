/**
 * Platform (Cipherverse master admin) login end to end on the test database: one generic 401 for
 * an unknown email and a wrong password, a lockout kept apart from organization logins of the same
 * address, the must-change-password gate, logout, and the wall between the two cookies (an
 * organization session never opens `/api/platform/*`, a platform session never opens an
 * organization route).
 */
import { apiErrorBodySchema, platformSessionResponseSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformAuditLog, platformSessions, platformUsers } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { emailFingerprint } from '../audit/audit.js';
import { LOGIN_MAX_FAILURES } from '../auth/login-throttle.js';
import { authUrl, Browser, nextEmail, signUpCompany, TEST_PASSWORD } from '../auth/test-support.js';
import { buildTestApp } from '../testing.js';
import {
  createPlatformTestUser,
  PLATFORM_TEMPORARY_PASSWORD,
  platformAuthUrl,
  signInPlatformUser,
} from './test-support.js';

const PLATFORM_COOKIE = 'small-erp-platform.session';
const ORG_COOKIE = 'small-erp.session_token';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function setCookieLines(response: LightMyRequestResponse): string[] {
  const raw = response.headers['set-cookie'];
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
}

describe.skipIf(testDatabaseUrl() === null)('platform auth API (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  describe('login', () => {
    it('sets an HTTP-only, SameSite=Strict cookie scoped to /api/platform', async () => {
      const created = await createPlatformTestUser(tdb.db);
      const browser = new Browser(app);
      const response = await browser.post(platformAuthUrl('login'), {
        email: created.email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });
      expect(response.statusCode).toBe(200);
      const body = platformSessionResponseSchema.parse(response.json());
      expect(body.user).toEqual({
        id: created.id,
        name: created.name,
        email: created.email,
        mustChangePassword: true,
      });
      const cookie = setCookieLines(response).find((l) => l.startsWith(`${PLATFORM_COOKIE}=`));
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\/api\/platform(;|$)/);
      expect(cookie).toMatch(/Max-Age=43200/);
      expect(browser.cookies.has(ORG_COOKIE)).toBe(false);
    });

    it('answers the same 401 for an unknown email and a wrong password', async () => {
      const created = await createPlatformTestUser(tdb.db);
      const wrong = await new Browser(app).post(platformAuthUrl('login'), {
        email: created.email,
        password: 'Wrong-password-2026',
      });
      const unknownEmail = nextEmail('nobody');
      const unknown = await new Browser(app).post(platformAuthUrl('login'), {
        email: unknownEmail,
        password: 'Wrong-password-2026',
      });
      expect(wrong.statusCode).toBe(401);
      expect(unknown.statusCode).toBe(401);
      expect(wrong.json()).toEqual(unknown.json());
      expect(errorOf(wrong).code).toBe('invalid_credentials');
      expect(setCookieLines(wrong).some((l) => l.startsWith(`${PLATFORM_COOKIE}=`))).toBe(false);

      const failed = await tdb.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'platform.auth.login.failed'));
      const reasons = failed.map((row) => (row.changes as { reason?: string } | null)?.reason);
      expect(reasons).toEqual(expect.arrayContaining(['wrong_password', 'unknown_email']));
      // Owner decision 2026-12-16: the typed email is kept next to its SHA-256, for both refusals.
      const changesOf = (email: string) =>
        failed.find((row) => (row.changes as { email?: string } | null)?.email === email)?.changes;
      expect(changesOf(created.email)).toEqual({
        reason: 'wrong_password',
        email: created.email,
        emailSha256: emailFingerprint(created.email),
      });
      expect(changesOf(unknownEmail)).toEqual({
        reason: 'unknown_email',
        email: unknownEmail,
        emailSha256: emailFingerprint(unknownEmail),
      });
      // Never the password.
      expect(JSON.stringify(failed)).not.toContain('Wrong-password-2026');
    });

    it('an organization user cannot log in to the platform with their own password', async () => {
      const org = await signUpCompany(new Browser(app));
      const response = await new Browser(app).post(platformAuthUrl('login'), {
        email: org.email,
        password: org.password,
      });
      expect(response.statusCode).toBe(401);
      expect(errorOf(response).code).toBe('invalid_credentials');
    });
  });

  describe('lockout', () => {
    it(`locks after ${String(LOGIN_MAX_FAILURES)} failures, even for the right password`, async () => {
      const created = await createPlatformTestUser(tdb.db);
      for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
        const failed = await new Browser(app).post(platformAuthUrl('login'), {
          email: created.email,
          password: 'Wrong-password-2026',
        });
        expect(failed.statusCode).toBe(401);
      }
      const locked = await new Browser(app).post(platformAuthUrl('login'), {
        email: created.email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });
      expect(locked.statusCode).toBe(429);
      expect(errorOf(locked).code).toBe('account_locked');
      expect(locked.headers['retry-after']).toBeDefined();
    });

    it('a locked platform email does not lock the organization login of the same address', async () => {
      const email = nextEmail('shared');
      const org = await signUpCompany(new Browser(app), { email });
      await createPlatformTestUser(tdb.db, { email });
      for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
        await new Browser(app).post(platformAuthUrl('login'), {
          email,
          password: 'Wrong-password-2026',
        });
      }
      const platformLocked = await new Browser(app).post(platformAuthUrl('login'), {
        email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });
      expect(platformLocked.statusCode).toBe(429);

      const orgLogin = await new Browser(app).post(authUrl('login'), {
        email,
        password: org.password,
      });
      expect(orgLogin.statusCode).toBe(200);
    });

    it('a locked organization email does not lock the platform login of the same address', async () => {
      const email = nextEmail('shared');
      await signUpCompany(new Browser(app), { email });
      await createPlatformTestUser(tdb.db, { email });
      for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
        await new Browser(app).post(authUrl('login'), { email, password: 'Wrong-password-2026' });
      }
      const orgLocked = await new Browser(app).post(authUrl('login'), {
        email,
        password: TEST_PASSWORD,
      });
      expect(orgLocked.statusCode).toBe(429);

      const platformLogin = await new Browser(app).post(platformAuthUrl('login'), {
        email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });
      expect(platformLogin.statusCode).toBe(200);
    });
  });

  describe('must change password', () => {
    it('allows only me / change password until the temporary password is changed', async () => {
      const created = await createPlatformTestUser(tdb.db);
      const browser = new Browser(app);
      await browser.post(platformAuthUrl('login'), {
        email: created.email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });

      expect((await browser.get(platformAuthUrl('me'))).statusCode).toBe(200);
      const blocked = await browser.get('/api/platform/organizations');
      expect(blocked.statusCode).toBe(403);
      expect(errorOf(blocked).code).toBe('password_change_required');
      expect((await browser.get('/api/platform/dashboard')).statusCode).toBe(403);

      const wrongCurrent = await browser.post(platformAuthUrl('changePassword'), {
        currentPassword: 'Not-the-password-1',
        newPassword: TEST_PASSWORD,
      });
      expect(wrongCurrent.statusCode).toBe(401);
      expect(errorOf(wrongCurrent).code).toBe('invalid_credentials');

      const changed = await browser.post(platformAuthUrl('changePassword'), {
        currentPassword: PLATFORM_TEMPORARY_PASSWORD,
        newPassword: TEST_PASSWORD,
      });
      expect(changed.statusCode).toBe(200);
      expect(platformSessionResponseSchema.parse(changed.json()).user.mustChangePassword).toBe(
        false,
      );
      expect((await browser.get('/api/platform/organizations')).statusCode).toBe(200);

      // The old password no longer works; the new one does.
      const old = await new Browser(app).post(platformAuthUrl('login'), {
        email: created.email,
        password: PLATFORM_TEMPORARY_PASSWORD,
      });
      expect(old.statusCode).toBe(401);
      const fresh = await new Browser(app).post(platformAuthUrl('login'), {
        email: created.email,
        password: TEST_PASSWORD,
      });
      expect(fresh.statusCode).toBe(200);
    });

    it('changing the password ends the other sessions, keeps this one', async () => {
      const team = await signInPlatformUser(app);
      const other = new Browser(app);
      expect(
        (
          await other.post(platformAuthUrl('login'), {
            email: team.email,
            password: team.password,
          })
        ).statusCode,
      ).toBe(200);
      const changed = await team.browser.post(platformAuthUrl('changePassword'), {
        currentPassword: team.password,
        newPassword: 'Another-strong-2026',
      });
      expect(changed.statusCode).toBe(200);
      expect((await team.browser.get(platformAuthUrl('me'))).statusCode).toBe(200);
      expect((await other.get(platformAuthUrl('me'))).statusCode).toBe(401);
    });
  });

  describe('logout', () => {
    it('ends the session, clears the cookie and audits; works without a session too', async () => {
      const team = await signInPlatformUser(app);
      const token = team.browser.cookies.get(PLATFORM_COOKIE);
      expect(token).toBeDefined();

      const out = await team.browser.post(platformAuthUrl('logout'));
      expect(out.statusCode).toBe(204);
      expect(setCookieLines(out).some((l) => /Max-Age=0/i.test(l))).toBe(true);
      expect(team.browser.cookies.has(PLATFORM_COOKIE)).toBe(false);

      // The old token is dead even when replayed.
      const replay = await app.inject({
        method: 'GET',
        url: platformAuthUrl('me'),
        headers: { cookie: `${PLATFORM_COOKIE}=${token ?? ''}` },
      });
      expect(replay.statusCode).toBe(401);

      const sessions = await tdb.db
        .select()
        .from(platformSessions)
        .where(eq(platformSessions.platformUserId, team.id));
      expect(sessions).toEqual([]);
      const audited = await tdb.db
        .select()
        .from(platformAuditLog)
        .where(
          and(
            eq(platformAuditLog.platformUserId, team.id),
            eq(platformAuditLog.action, 'platform.auth.logout'),
          ),
        );
      expect(audited).toHaveLength(1);

      expect((await new Browser(app).post(platformAuthUrl('logout'))).statusCode).toBe(204);
    });
  });

  describe('session end', () => {
    it('an expired session (12 h absolute) is refused and its cookie cleared', async () => {
      const team = await signInPlatformUser(app);
      await tdb.db
        .update(platformSessions)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(platformSessions.platformUserId, team.id));
      const response = await team.browser.get('/api/platform/organizations');
      expect(response.statusCode).toBe(401);
      expect(setCookieLines(response).some((l) => /Max-Age=0/i.test(l))).toBe(true);
    });

    it('a switched-off platform user loses the session and is told only after the right password', async () => {
      const team = await signInPlatformUser(app);
      await tdb.db
        .update(platformUsers)
        .set({ isActive: false })
        .where(eq(platformUsers.id, team.id));
      expect((await team.browser.get(platformAuthUrl('me'))).statusCode).toBe(401);
      const wrong = await new Browser(app).post(platformAuthUrl('login'), {
        email: team.email,
        password: 'Wrong-password-2026',
      });
      expect(errorOf(wrong).code).toBe('invalid_credentials');
      const right = await new Browser(app).post(platformAuthUrl('login'), {
        email: team.email,
        password: team.password,
      });
      expect(right.statusCode).toBe(403);
      expect(errorOf(right).code).toBe('account_disabled');
    });
  });

  describe('the two logins never cross', () => {
    it('an organization session cannot open any /api/platform route', async () => {
      const orgBrowser = new Browser(app);
      await signUpCompany(orgBrowser);
      expect(orgBrowser.cookies.has(ORG_COOKIE)).toBe(true);

      for (const url of [
        platformAuthUrl('me'),
        '/api/platform/organizations',
        '/api/platform/dashboard',
        '/api/platform/payments',
        '/api/platform/payments/due',
      ]) {
        const response = await orgBrowser.get(url);
        expect(response.statusCode, url).toBe(401);
        expect(errorOf(response).code).toBe('unauthorized');
      }
    });

    it('a platform session cannot open organization routes', async () => {
      const team = await signInPlatformUser(app);
      expect(team.browser.cookies.has(ORG_COOKIE)).toBe(false);
      for (const url of [authUrl('session'), '/api/settings/subscription', '/api/masters/uoms']) {
        const response = await team.browser.get(url);
        expect(response.statusCode, url).toBe(401);
      }
    });

    it('a browser holding both cookies gets each side only through its own cookie', async () => {
      const team = await signInPlatformUser(app);
      const { session } = await signUpCompany(team.browser);
      const orgSession = await team.browser.get(authUrl('session'));
      expect(orgSession.statusCode).toBe(200);
      expect(orgSession.json<{ company: { id: string } }>().company.id).toBe(session.company.id);
      const me = await team.browser.get(platformAuthUrl('me'));
      expect(platformSessionResponseSchema.parse(me.json()).user.id).toBe(team.id);

      // Organization logout leaves the platform session alone.
      await team.browser.post(authUrl('logout'));
      expect((await team.browser.get(platformAuthUrl('me'))).statusCode).toBe(200);
    });
  });
});

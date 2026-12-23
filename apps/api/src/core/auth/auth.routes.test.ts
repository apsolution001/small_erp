/**
 * Login system end to end on the test database (`small_erp_test`): Better Auth sessions, sign-up,
 * login with lockout, logout, session, change password, the `must_change_password` gate and
 * company isolation. Each simulated browser keeps its own cookies and client IP.
 */
import { randomUUID } from 'node:crypto';
import {
  API_BASE_PATH,
  apiErrorBodySchema,
  DEFAULT_PURCHASE_POSTING,
  DEFAULT_SALES_POSTING,
  DOCUMENT_TYPES,
  sessionResponseSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { account, companies, documentPrefixes, session, user } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { buildTestApp } from '../testing.js';
import { AdminPasswordResetError, resetUserPassword } from './admin-password-reset.js';
import { requireAuth } from './guard.js';
import { LOGIN_MAX_FAILURES } from './login-throttle.js';
import { authUrl, Browser, nextEmail, signUpCompany, TEST_PASSWORD } from './test-support.js';

const COOKIE = 'small-erp.session_token';
const PROTECTED_URL = `${API_BASE_PATH}/test/protected`;

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function setCookieLines(response: LightMyRequestResponse): string[] {
  const raw = response.headers['set-cookie'];
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
}

describe.skipIf(testDatabaseUrl() === null)('auth API (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    // A protected route like every module route: access declared + tenant from the session only.
    app.post(PROTECTED_URL, { config: { access: 'authenticated' } }, (request) => {
      const { company, user: signedIn } = requireAuth(request);
      return { companyId: company.id, userId: signedIn.id };
    });
    await app.ready();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function userRow(email: string) {
    const [row] = await tdb.db.select().from(user).where(eq(user.email, email));
    if (!row) throw new Error(`no user ${email}`);
    return row;
  }

  describe('sign-up', () => {
    it('creates the company, its first user and the credential, and signs in', async () => {
      const browser = new Browser(app);
      const email = nextEmail('owner');
      const response = await browser.post(authUrl('signup'), {
        companyName: '  Shree Steel ',
        name: 'Ravi Patel',
        email: email.toUpperCase(),
        mobile: '+91 98765-43210',
        password: TEST_PASSWORD,
      });
      expect(response.statusCode).toBe(201);
      const body = sessionResponseSchema.parse(response.json());
      expect(body.user).toMatchObject({
        name: 'Ravi Patel',
        email,
        mobile: '9876543210',
        mustChangePassword: false,
      });
      expect(body.company.name).toBe('Shree Steel');

      const row = await userRow(email);
      expect(row.companyId).toBe(body.company.id);
      expect(row.isActive).toBe(true);
      const [credential] = await tdb.db.select().from(account).where(eq(account.userId, row.id));
      expect(credential?.providerId).toBe('credential');
      expect(credential?.password).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
      expect(credential?.password).not.toContain(TEST_PASSWORD);

      const cookie = setCookieLines(response).find((line) => line.startsWith(`${COOKIE}=`));
      expect(cookie).toBeDefined();
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).toMatch(/Max-Age=604800/);
      expect(cookie).not.toMatch(/Secure/);

      const me = await browser.get(authUrl('session'));
      expect(me.statusCode).toBe(200);
      expect(sessionResponseSchema.parse(me.json())).toEqual(body);
    });

    it('gives the new company exactly one default prefix per document type', async () => {
      const { session: signedUp } = await signUpCompany(new Browser(app));
      const rows = await tdb.db
        .select({ documentType: documentPrefixes.documentType, prefix: documentPrefixes.prefix })
        .from(documentPrefixes)
        .where(eq(documentPrefixes.companyId, signedUp.company.id));
      const expected = Object.entries(DOCUMENT_TYPES).map(([documentType, { defaultPrefix }]) => ({
        documentType,
        prefix: defaultPrefix,
      }));
      expect(rows).toHaveLength(15);
      expect(rows).toEqual(expect.arrayContaining(expected));
    });

    it('409 email_taken for an existing email in any case, and leaves no company behind', async () => {
      const first = await signUpCompany(new Browser(app));
      const browser = new Browser(app);
      const companyName = `Rollback Co ${nextEmail()}`;
      const response = await browser.post(authUrl('signup'), {
        companyName,
        name: 'Someone Else',
        email: `  ${first.email.toUpperCase()} `,
        password: TEST_PASSWORD,
      });
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).code).toBe('email_taken');
      expect(browser.cookies.size).toBe(0);
      // The company insert ran before the user insert failed: the transaction rolled it back.
      const left = await tdb.db.select().from(companies).where(eq(companies.name, companyName));
      expect(left).toEqual([]);
    });

    it('400 validation_failed with the invalid fields', async () => {
      const response = await new Browser(app).post(authUrl('signup'), {
        companyName: ' ',
        name: 'A',
        email: 'not-an-email',
        password: 'short',
      });
      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('validation_failed');
      const paths = (error.details?.fields as { path: string }[]).map((f) => f.path).sort();
      expect(paths).toEqual(['companyName', 'email', 'password']);
    });

    it('ignores a company_id sent in the body', async () => {
      const victim = await signUpCompany(new Browser(app));
      const browser = new Browser(app);
      const response = await browser.post(authUrl('signup'), {
        companyName: 'Attacker Co',
        name: 'Mallory',
        email: nextEmail('mallory'),
        password: TEST_PASSWORD,
        companyId: victim.session.company.id,
        company_id: victim.session.company.id,
      });
      expect(response.statusCode).toBe(201);
      expect(sessionResponseSchema.parse(response.json()).company.id).not.toBe(
        victim.session.company.id,
      );
    });

    it('signing up in a browser that holds another session ends that session', async () => {
      const browser = new Browser(app);
      const first = await signUpCompany(browser);
      const firstUser = await userRow(first.email);
      await signUpCompany(browser);
      const left = await tdb.db.select().from(session).where(eq(session.userId, firstUser.id));
      expect(left).toEqual([]);
    });
  });

  describe('login', () => {
    it('signs in with the right password (email in any case) and sets the cookie', async () => {
      const { email, session: signedUp } = await signUpCompany(new Browser(app));
      const browser = new Browser(app);
      const response = await browser.post(authUrl('login'), {
        email: ` ${email.toUpperCase()}`,
        password: TEST_PASSWORD,
      });
      expect(response.statusCode).toBe(200);
      expect(sessionResponseSchema.parse(response.json())).toEqual(signedUp);
      expect([...browser.cookies.keys()]).toContain(COOKIE);
      expect((await browser.get(authUrl('session'))).statusCode).toBe(200);
    });

    it('answers a wrong password and an unknown email identically (401)', async () => {
      const { email } = await signUpCompany(new Browser(app));
      const wrong = await new Browser(app).post(authUrl('login'), {
        email,
        password: 'wrong-password-1',
      });
      const unknown = await new Browser(app).post(authUrl('login'), {
        email: nextEmail('nobody'),
        password: 'wrong-password-1',
      });
      expect(wrong.statusCode).toBe(401);
      expect(unknown.statusCode).toBe(401);
      expect(wrong.json()).toEqual(unknown.json());
      expect(errorOf(wrong).code).toBe('invalid_credentials');
      expect(setCookieLines(wrong)).toEqual([]);
    });

    it(`locks the email after ${String(LOGIN_MAX_FAILURES)} failures, even for the right password`, async () => {
      const { email } = await signUpCompany(new Browser(app));
      for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
        // A new IP each time: the per-email lock, not the per-IP limit, is under test.
        const failed = await new Browser(app).post(authUrl('login'), {
          email,
          password: `wrong-password-${String(i)}`,
        });
        expect(failed.statusCode).toBe(401);
      }
      const locked = await new Browser(app).post(authUrl('login'), {
        email,
        password: TEST_PASSWORD,
      });
      expect(locked.statusCode).toBe(429);
      expect(errorOf(locked).code).toBe('account_locked');
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(14 * 60);

      // Another email is not affected.
      const other = await signUpCompany(new Browser(app));
      const ok = await new Browser(app).post(authUrl('login'), {
        email: other.email,
        password: TEST_PASSWORD,
      });
      expect(ok.statusCode).toBe(200);
    });

    it('a correct password resets the failure count', async () => {
      const { email } = await signUpCompany(new Browser(app));
      const tryLogin = (password: string) =>
        new Browser(app).post(authUrl('login'), { email, password });
      for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i += 1) {
        expect((await tryLogin('wrong-password-x')).statusCode).toBe(401);
      }
      expect((await tryLogin(TEST_PASSWORD)).statusCode).toBe(200);
      for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i += 1) {
        expect((await tryLogin('wrong-password-y')).statusCode).toBe(401);
      }
      expect((await tryLogin(TEST_PASSWORD)).statusCode).toBe(200);
    });

    it('403 account_disabled for an inactive user, only after the right password', async () => {
      const holder = new Browser(app);
      const { email } = await signUpCompany(holder);
      await tdb.db.update(user).set({ isActive: false }).where(eq(user.email, email));

      const wrong = await new Browser(app).post(authUrl('login'), {
        email,
        password: 'wrong-password-1',
      });
      expect(wrong.statusCode).toBe(401);
      expect(errorOf(wrong).code).toBe('invalid_credentials');

      const browser = new Browser(app);
      const right = await browser.post(authUrl('login'), { email, password: TEST_PASSWORD });
      expect(right.statusCode).toBe(403);
      expect(errorOf(right).code).toBe('account_disabled');
      expect(browser.cookies.size).toBe(0);

      // A session from before the switch-off stops working at once.
      expect((await holder.get(authUrl('session'))).statusCode).toBe(401);
    });

    it('limits login attempts per IP (10 a minute)', async () => {
      const browser = new Browser(app);
      const codes: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        const response = await browser.post(authUrl('login'), {
          email: nextEmail('flood'),
          password: 'wrong-password-1',
        });
        codes.push(response.statusCode);
      }
      expect(codes.slice(0, 10).every((code) => code === 401)).toBe(true);
      expect(codes[10]).toBe(429);
    });
  });

  describe('session and logout', () => {
    it('GET session: 401 without a cookie and with a forged one', async () => {
      const none = await new Browser(app).get(authUrl('session'));
      expect(none.statusCode).toBe(401);
      expect(errorOf(none).code).toBe('unauthorized');

      const forged = new Browser(app);
      forged.cookies.set(COOKIE, 'not-a-real-token.signature');
      expect((await forged.get(authUrl('session'))).statusCode).toBe(401);
    });

    it('logout deletes the session and clears the cookie', async () => {
      const browser = new Browser(app);
      const { email } = await signUpCompany(browser);
      const stolenCookie = browser.cookieHeader();
      const response = await browser.post(authUrl('logout'));
      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
      expect(browser.cookies.has(COOKIE)).toBe(false);

      const row = await userRow(email);
      expect(await tdb.db.select().from(session).where(eq(session.userId, row.id))).toEqual([]);
      // Replaying the old cookie no longer works: the session row is gone.
      const replay = await app.inject({
        method: 'GET',
        url: authUrl('session'),
        headers: { cookie: stolenCookie },
      });
      expect(replay.statusCode).toBe(401);
    });

    it('logout without a session is fine (204)', async () => {
      const response = await new Browser(app).post(authUrl('logout'));
      expect(response.statusCode).toBe(204);
    });

    it('slides the session: a day after the last refresh the expiry moves to now + 7 days', async () => {
      const browser = new Browser(app);
      const { email } = await signUpCompany(browser);
      const row = await userRow(email);
      const dayMs = 86_400_000;
      // As if the session was created 2 days ago: expiry in 5 days.
      await tdb.db
        .update(session)
        .set({ expiresAt: new Date(Date.now() + 5 * dayMs) })
        .where(eq(session.userId, row.id));
      const response = await browser.get(authUrl('session'));
      expect(response.statusCode).toBe(200);
      const [slid] = await tdb.db.select().from(session).where(eq(session.userId, row.id));
      expect(slid?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 7 * dayMs - 60_000);
      expect(setCookieLines(response).some((line) => line.startsWith(`${COOKIE}=`))).toBe(true);
    });

    it('an expired session is refused', async () => {
      const browser = new Browser(app);
      const { email } = await signUpCompany(browser);
      const row = await userRow(email);
      await tdb.db
        .update(session)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(session.userId, row.id));
      expect((await browser.get(authUrl('session'))).statusCode).toBe(401);
    });
  });

  describe('change password', () => {
    it('needs a session', async () => {
      const response = await new Browser(app).post(authUrl('changePassword'), {
        currentPassword: TEST_PASSWORD,
        newPassword: 'Another-pass-2026',
      });
      expect(response.statusCode).toBe(401);
      expect(errorOf(response).code).toBe('unauthorized');
    });

    it('401 invalid_credentials for a wrong current password', async () => {
      const browser = new Browser(app);
      await signUpCompany(browser);
      const response = await browser.post(authUrl('changePassword'), {
        currentPassword: 'wrong-password-1',
        newPassword: 'Another-pass-2026',
      });
      expect(response.statusCode).toBe(401);
      expect(errorOf(response).code).toBe('invalid_credentials');
      // Still signed in.
      expect((await browser.get(authUrl('session'))).statusCode).toBe(200);
    });

    it('sets the new password, keeps this session and ends any other one', async () => {
      const here = new Browser(app);
      const { email } = await signUpCompany(here);
      // A second live session (two logins that raced): a copy of this one's row.
      const row = await userRow(email);
      const [current] = await tdb.db.select().from(session).where(eq(session.userId, row.id));
      if (!current) throw new Error('no session');
      await tdb.db
        .insert(session)
        .values({ ...current, id: randomUUID(), token: `${current.token}-other` });

      const newPassword = 'Another-pass-2026';
      const response = await here.post(authUrl('changePassword'), {
        currentPassword: TEST_PASSWORD,
        newPassword,
      });
      expect(response.statusCode).toBe(200);
      expect(sessionResponseSchema.parse(response.json()).user.mustChangePassword).toBe(false);

      expect((await here.get(authUrl('session'))).statusCode).toBe(200);
      const left = await tdb.db.select().from(session).where(eq(session.userId, row.id));
      expect(left.map((s) => s.id)).toEqual([current.id]);
      const oldLogin = await new Browser(app).post(authUrl('login'), {
        email,
        password: TEST_PASSWORD,
      });
      expect(oldLogin.statusCode).toBe(401);
      const newLogin = await new Browser(app).post(authUrl('login'), {
        email,
        password: newPassword,
      });
      expect(newLogin.statusCode).toBe(200);
    });

    it('rejects a new password equal to the current one (shared schema)', async () => {
      const browser = new Browser(app);
      await signUpCompany(browser);
      const response = await browser.post(authUrl('changePassword'), {
        currentPassword: TEST_PASSWORD,
        newPassword: TEST_PASSWORD,
      });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('validation_failed');
    });
  });

  describe('admin password reset and must_change_password', () => {
    it('reset ends sessions; the temporary password only opens session, logout and change password', async () => {
      const old = new Browser(app);
      const { email } = await signUpCompany(old);
      const reset = await resetUserPassword(tdb.db, email.toUpperCase());
      expect(reset.email).toBe(email);
      expect((await old.get(authUrl('session'))).statusCode).toBe(401);
      expect((await userRow(email)).mustChangePassword).toBe(true);

      const oldPassword = await new Browser(app).post(authUrl('login'), {
        email,
        password: TEST_PASSWORD,
      });
      expect(oldPassword.statusCode).toBe(401);

      const browser = new Browser(app);
      const login = await browser.post(authUrl('login'), {
        email,
        password: reset.temporaryPassword,
      });
      expect(login.statusCode).toBe(200);
      expect(sessionResponseSchema.parse(login.json()).user.mustChangePassword).toBe(true);

      const session = await browser.get(authUrl('session'));
      expect(session.statusCode).toBe(200);
      const blocked = await browser.post(PROTECTED_URL, {});
      expect(blocked.statusCode).toBe(403);
      expect(errorOf(blocked).code).toBe('password_change_required');

      const changed = await browser.post(authUrl('changePassword'), {
        currentPassword: reset.temporaryPassword,
        newPassword: 'Brand-new-pass-2026',
      });
      expect(changed.statusCode).toBe(200);
      expect(sessionResponseSchema.parse(changed.json()).user.mustChangePassword).toBe(false);
      expect((await browser.post(PROTECTED_URL, {})).statusCode).toBe(200);
      expect((await userRow(email)).mustChangePassword).toBe(false);
    });

    it('reset of an unknown or invalid email fails clearly and changes nothing', async () => {
      await expect(resetUserPassword(tdb.db, nextEmail('ghost'))).rejects.toThrow(
        AdminPasswordResetError,
      );
      await expect(resetUserPassword(tdb.db, 'not-an-email')).rejects.toThrow(/not a valid email/);
    });

    it('logout works while a password change is pending', async () => {
      const { email } = await signUpCompany(new Browser(app));
      const { temporaryPassword } = await resetUserPassword(tdb.db, email);
      const browser = new Browser(app);
      await browser.post(authUrl('login'), { email, password: temporaryPassword });
      expect((await browser.post(authUrl('logout'))).statusCode).toBe(204);
      expect((await browser.get(authUrl('session'))).statusCode).toBe(401);
    });
  });

  describe('company isolation', () => {
    it('each user only ever sees their own company; the browser cannot choose another', async () => {
      const browserA = new Browser(app);
      const a = await signUpCompany(browserA, { companyName: 'Company A' });
      const browserB = new Browser(app);
      const b = await signUpCompany(browserB, { companyName: 'Company B' });
      expect(a.session.company.id).not.toBe(b.session.company.id);

      const sessionA = sessionResponseSchema.parse((await browserA.get(authUrl('session'))).json());
      const sessionB = sessionResponseSchema.parse((await browserB.get(authUrl('session'))).json());
      expect(sessionA.company).toEqual({
        id: a.session.company.id,
        name: 'Company A',
        logoUpdatedAt: null,
        salesPosting: DEFAULT_SALES_POSTING,
        purchasePosting: DEFAULT_PURCHASE_POSTING,
      });
      expect(sessionB.company).toEqual({
        id: b.session.company.id,
        name: 'Company B',
        logoUpdatedAt: null,
        salesPosting: DEFAULT_SALES_POSTING,
        purchasePosting: DEFAULT_PURCHASE_POSTING,
      });

      // B sends A's company id every way it can; the tenant still comes from B's session.
      const response = await browserB.request({
        method: 'POST',
        url: `${PROTECTED_URL}?companyId=${a.session.company.id}`,
        payload: { companyId: a.session.company.id, company_id: a.session.company.id },
        headers: { 'x-company-id': a.session.company.id },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        companyId: b.session.company.id,
        userId: b.session.user.id,
      });
    });

    it('protected routes answer 401 before reading the body when signed out', async () => {
      const response = await new Browser(app).request({
        method: 'POST',
        url: PROTECTED_URL,
        payload: '{not json',
        headers: { 'content-type': 'application/json' },
      });
      expect(response.statusCode).toBe(401);
    });
  });
});

describe.skipIf(testDatabaseUrl() === null)('auth cookies in production', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { NODE_ENV: 'production', APP_URL: 'https://erp.example.com' },
      deps: { db: tdb.handle },
    });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('uses a __Secure- cookie with the Secure flag', async () => {
    const browser = new Browser(app);
    await signUpCompany(browser);
    expect([...browser.cookies.keys()]).toContain(`__Secure-${COOKIE}`);
    const response = await browser.get(authUrl('session'));
    expect(response.statusCode).toBe(200);
    const logout = await browser.post(authUrl('logout'));
    const cleared = setCookieLines(logout).find((line) => line.startsWith(`__Secure-${COOKIE}=`));
    expect(cleared).toMatch(/Secure/);
    expect(cleared).toMatch(/Max-Age=0/i);
  });
});

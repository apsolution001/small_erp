/** Public sign-up from start to finish: what is created, and what is refused. */
import {
  DOCUMENT_TYPES,
  nextCodeResponseSchema,
  sessionResponseSchema,
  signupStartedSchema,
  warehouseListResponseSchema,
} from '@erp/shared';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  account,
  companies,
  companySubscriptions,
  documentPrefixes,
  user,
  warehouses,
} from '../../db/schema/index.js';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import {
  call,
  companiesNamed,
  errorOf,
  fieldPaths,
  openSignupApp,
  organization,
  patchSignup,
  secondsAgo,
  signupRow,
  startBody,
  startByRoute,
  type SignupApp,
} from './signup-test-setup.js';
import {
  authUrl,
  Browser,
  insertTestSignup,
  nextEmail,
  signUpCompany,
  TEST_PASSWORD,
} from './test-support.js';

const COOKIE = 'small-erp.session_token';
const DAY_MS = 86_400_000;

/** The date in India (UTC+5:30), `days` from now. */
function indiaDate(days: number): string {
  return new Date(Date.now() + 5.5 * 3_600_000 + days * DAY_MS).toISOString().slice(0, 10);
}

describe.skipIf(testDatabaseUrl() === null)('public sign-up (needs the test database)', () => {
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await ctx.close();
  });

  /** A verified sign-up made through the real start and verify steps. */
  async function verified(overrides: Record<string, unknown> = {}) {
    const started = await startByRoute(ctx, overrides);
    const response = await call(ctx.app, 'verify', { token: started.token, otp: started.otp });
    expect(response.statusCode, response.body).toBe(200);
    return started;
  }

  async function completed(overrides: Record<string, unknown> = {}) {
    const { token } = await insertTestSignup(ctx.app);
    const browser = new Browser(ctx.app);
    const response = await call(ctx.app, 'complete', organization(token, overrides), browser);
    expect(response.statusCode, response.body).toBe(201);
    return { browser, token, session: sessionResponseSchema.parse(response.json()) };
  }

  function warehouseRows(companyId: string) {
    return ctx.tdb.db
      .select({ code: warehouses.code, name: warehouses.name })
      .from(warehouses)
      .where(eq(warehouses.companyId, companyId))
      .orderBy(asc(warehouses.code));
  }

  describe('positive cases', () => {
    it('start emails a six-digit code and creates no user yet', async () => {
      const email = nextEmail('owner');
      const before = Date.now();
      const response = await call(ctx.app, 'start', startBody({ email: email.toUpperCase() }));
      expect(response.statusCode, response.body).toBe(200);
      const body = signupStartedSchema.parse(response.json());
      expect(body.email).toBe(email);
      expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(body.resendAfterSeconds).toBe(60);
      const tenMinutes = before + 10 * 60_000;
      expect(Date.parse(body.otpExpiresAt)).toBeGreaterThanOrEqual(tenMinutes);
      expect(Date.parse(body.otpExpiresAt)).toBeLessThan(tenMinutes + 60_000);
      expect(ctx.email.to(email)).toHaveLength(1);
      expect(ctx.email.otpFor(email)).toMatch(/^\d{6}$/);
      expect(await ctx.tdb.db.select().from(user).where(eq(user.email, email))).toEqual([]);
      const row = await signupRow(ctx.tdb, body.token);
      expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + DAY_MS);
      expect(row.expiresAt.getTime()).toBeLessThan(before + DAY_MS + 60_000);
    });

    it('the whole flow creates the company, the Admin and one warehouse, and signs in', async () => {
      const { token, email } = await verified({ mobile: '+91 98765-43210' });
      const browser = new Browser(ctx.app);
      const body = organization(token, { companyName: '  Shree Steel ' });
      const response = await call(ctx.app, 'complete', body, browser);
      expect(response.statusCode, response.body).toBe(201);
      const session = sessionResponseSchema.parse(response.json());
      expect(session.user).toMatchObject({
        name: 'Ravi Patel',
        email,
        mobile: '9876543210',
        mustChangePassword: false,
      });
      expect(session.company.name).toBe('Shree Steel');
      expect(session.role?.isAdmin).toBe(true);
      expect(await warehouseRows(session.company.id)).toEqual([{ code: 'WH-0001', name: 'Main' }]);

      const [credential] = await ctx.tdb.db
        .select()
        .from(account)
        .where(eq(account.userId, session.user.id));
      expect(credential?.providerId).toBe('credential');
      expect(credential?.password).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);

      const cookie = [response.headers['set-cookie']]
        .flat()
        .find((line) => line?.startsWith(`${COOKIE}=`));
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).toMatch(/Max-Age=604800/);
      expect(cookie).not.toMatch(/Secure/);
      const me = await browser.get(authUrl('session'));
      expect(sessionResponseSchema.parse(me.json())).toEqual(session);
    });

    it('stores two warehouses in order, and the next code offered is WH-0003', async () => {
      const { browser, session } = await completed({ warehouses: ['Main', 'Godown'] });
      expect(await warehouseRows(session.company.id)).toEqual([
        { code: 'WH-0001', name: 'Main' },
        { code: 'WH-0002', name: 'Godown' },
      ]);
      const next = await browser.get('/api/masters/warehouses/next-code');
      expect(next.statusCode, next.body).toBe(200);
      expect(nextCodeResponseSchema.parse(next.json()).code).toBe('WH-0003');
    });

    it('starts a trial of 14 days for 1 user', async () => {
      const firstDay = indiaDate(13);
      const { session } = await completed();
      // Day 1 is the sign-up day, so the 14th day is 13 days later.
      const expected = [firstDay, indiaDate(13)];
      const [row] = await ctx.tdb.db
        .select()
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, session.company.id));
      expect(row).toMatchObject({ seats: 1, trialKind: 'TRIAL', paidUntil: null });
      expect(expected).toContain(row?.trialEndsOn);
      expect(session.subscription).toMatchObject({
        status: 'trial',
        access: 'full',
        seats: 1,
        seatsUsed: 1,
      });
    });

    it('stores the business type, the state and the GSTIN of the company', async () => {
      const { session } = await completed({
        businessType: 'MANUFACTURER',
        stateCode: '27',
        gstin: '27aapfu0939f1zv',
      });
      const [company] = await ctx.tdb.db
        .select()
        .from(companies)
        .where(eq(companies.id, session.company.id));
      expect(company).toMatchObject({
        businessType: 'MANUFACTURER',
        stateCode: '27',
        gstin: '27AAPFU0939F1ZV',
      });
    });

    it('gives the new company one number prefix for every document type', async () => {
      const { session } = await completed();
      const rows = await ctx.tdb.db
        .select({ documentType: documentPrefixes.documentType, prefix: documentPrefixes.prefix })
        .from(documentPrefixes)
        .where(eq(documentPrefixes.companyId, session.company.id));
      const expected = Object.entries(DOCUMENT_TYPES).map(([documentType, { defaultPrefix }]) => ({
        documentType,
        prefix: defaultPrefix,
      }));
      expect(rows).toHaveLength(expected.length);
      expect(rows).toEqual(expect.arrayContaining(expected));
    });

    it('uses the sign-up up and clears its stored hashes', async () => {
      const { token } = await completed();
      const row = await signupRow(ctx.tdb, token);
      expect(row.completedAt).not.toBeNull();
      expect(row.passwordHash).toBe('');
      expect(row.otpHash).toBe('');
    });

    it('lets the new Admin log in with the password of the first step', async () => {
      const { token, email } = await verified();
      await call(ctx.app, 'complete', organization(token));
      const response = await new Browser(ctx.app).post(authUrl('login'), {
        email,
        password: TEST_PASSWORD,
      });
      expect(response.statusCode, response.body).toBe(200);
    });
  });

  describe('negative cases', () => {
    it('answers 409 email_taken in any letter case and sends no email', async () => {
      const first = await signUpCompany(new Browser(ctx.app));
      const sentBefore = ctx.email.sent.length;
      const body = startBody({ email: `  ${first.email.toUpperCase()} ` });
      const response = await call(ctx.app, 'start', body);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).code).toBe('email_taken');
      expect(fieldPaths(response)).toEqual(['email']);
      expect(ctx.email.sent).toHaveLength(sentBefore);
    });

    it('rolls everything back when the email got an account in the meantime', async () => {
      const owner = await signUpCompany(new Browser(ctx.app));
      const { token } = await insertTestSignup(ctx.app, { email: owner.email });
      const body = organization(token);
      const browser = new Browser(ctx.app);
      const response = await call(ctx.app, 'complete', body, browser);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).code).toBe('email_taken');
      expect(browser.cookies.size).toBe(0);
      expect(await companiesNamed(ctx.tdb, body.companyName)).toEqual([]);
      expect((await signupRow(ctx.tdb, token)).completedAt).toBeNull();
    });

    it('answers 400 with the invalid fields of the first step', async () => {
      const response = await call(ctx.app, 'start', {
        name: ' ',
        email: 'not-an-email',
        mobile: '12345',
        password: 'short',
      });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('validation_failed');
      expect(fieldPaths(response).sort()).toEqual(['email', 'mobile', 'name', 'password']);
    });

    it.each([
      ['a GSTIN of another state', { gstin: '27AAPFU0939F1ZV' }, 'gstin'],
      ['no warehouse', { warehouses: [] }, 'warehouses'],
      ['three warehouses', { warehouses: ['One', 'Two', 'Three'] }, 'warehouses'],
      ['the same warehouse twice', { warehouses: ['Main', 'main'] }, 'warehouses.1'],
    ])('refuses %s and creates nothing', async (_label, change, path) => {
      const { token } = await insertTestSignup(ctx.app);
      const body = organization(token, change);
      const response = await call(ctx.app, 'complete', body);
      expect(response.statusCode).toBe(400);
      expect(fieldPaths(response)).toEqual([path]);
      expect(await companiesNamed(ctx.tdb, body.companyName)).toEqual([]);
      expect((await signupRow(ctx.tdb, token)).completedAt).toBeNull();
    });

    it('refuses to complete before the email is verified', async () => {
      const { token } = await startByRoute(ctx);
      const body = organization(token);
      const response = await call(ctx.app, 'complete', body);
      expect(response.statusCode).toBe(422);
      expect(errorOf(response).code).toBe('otp_invalid');
      expect(await companiesNamed(ctx.tdb, body.companyName)).toEqual([]);
    });

    it.each(['resend', 'verify', 'complete'] as const)(
      'answers 410 signup_expired at %s for an unknown token',
      async (step) => {
        const token = 'A'.repeat(43);
        const body = step === 'complete' ? organization(token) : { token, otp: '123456' };
        const response = await call(ctx.app, step, body);
        expect(response.statusCode).toBe(410);
        expect(errorOf(response).code).toBe('signup_expired');
      },
    );

    it('has no one-step sign-up route any more (404)', async () => {
      const response = await new Browser(ctx.app).post('/api/auth/signup', {
        companyName: 'Old Way',
        name: 'Ravi',
        email: nextEmail('old'),
        password: TEST_PASSWORD,
      });
      expect(response.statusCode).toBe(404);
      expect(await companiesNamed(ctx.tdb, 'Old Way')).toEqual([]);
    });
  });

  describe('edge cases', () => {
    it.each(['resend', 'verify', 'complete'] as const)(
      'answers 410 at %s for a sign-up older than 24 hours',
      async (step) => {
        const { token, otp } = await insertTestSignup(ctx.app, { verified: false });
        await patchSignup(ctx.tdb, token, { expiresAt: secondsAgo(1) });
        const body = step === 'complete' ? organization(token) : { token, otp };
        const response = await call(ctx.app, step, body);
        expect(response.statusCode).toBe(410);
        expect(errorOf(response).code).toBe('signup_expired');
      },
    );

    it('a completed sign-up cannot be completed a second time', async () => {
      const { token } = await completed();
      const body = organization(token);
      const response = await call(ctx.app, 'complete', body);
      expect(response.statusCode).toBe(410);
      expect(errorOf(response).code).toBe('signup_expired');
      expect(await companiesNamed(ctx.tdb, body.companyName)).toEqual([]);
    });

    it('ignores a company id sent in the body and keeps the two companies apart', async () => {
      const a = await completed({ warehouses: ['A store'] });
      const b = await completed({
        warehouses: ['B store'],
        companyId: a.session.company.id,
        company_id: a.session.company.id,
      });
      expect(b.session.company.id).not.toBe(a.session.company.id);
      expect(await warehouseRows(a.session.company.id)).toEqual([
        { code: 'WH-0001', name: 'A store' },
      ]);
      const list = await b.browser.get('/api/masters/warehouses');
      const names = warehouseListResponseSchema.parse(list.json()).items.map((item) => item.name);
      expect(names).toEqual(['B store']);
    });

    it('completing in a browser that holds another session ends that session', async () => {
      const browser = new Browser(ctx.app);
      await signUpCompany(browser);
      const oldCookie = browser.cookieHeader();
      await signUpCompany(browser);
      const replay = await ctx.app.inject({
        method: 'GET',
        url: authUrl('session'),
        headers: { cookie: oldCookie },
      });
      expect(replay.statusCode).toBe(401);
    });
  });
});

/** Forgotten password by email: the steps, their limits, and that no answer reveals an account. */
import {
  PASSWORD_RESET_ROUTES,
  passwordResetStartedSchema,
  type PasswordResetStarted,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLog,
  companySubscriptions,
  emailUsage,
  passwordResetRequests,
  session as sessions,
  user,
} from '../../db/schema/index.js';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import { EmailError } from '../email/email.js';
import {
  errorOf,
  fieldPaths,
  openSignupApp,
  secondsAgo,
  tokenHashOf,
  wrongOtp,
  type SignupApp,
} from './signup-test-setup.js';
import { authUrl, Browser, nextEmail, signUpCompany, TEST_PASSWORD } from './test-support.js';

const NEW_PASSWORD = 'Brand-new-pass-2027';

describe.skipIf(testDatabaseUrl() === null)('password reset (needs the test database)', () => {
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp();
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(() => {
    ctx.email.failWith = null;
  });

  afterAll(async () => {
    await ctx.close();
  });

  /** One call from a new browser (the per-IP limits are not under test). */
  const call = (step: keyof typeof PASSWORD_RESET_ROUTES, body: object) =>
    new Browser(ctx.app).post(`/api${PASSWORD_RESET_ROUTES[step]}`, body);

  const logIn = (email: string, password: string) =>
    new Browser(ctx.app).post(authUrl('login'), { email, password });

  const rowOf = async (token: string) => {
    const [row] = await ctx.tdb.db
      .select()
      .from(passwordResetRequests)
      .where(eq(passwordResetRequests.tokenHash, tokenHashOf(token)));
    if (!row) throw new Error('no reset row');
    return row;
  };

  const patch = (token: string, values: Partial<typeof passwordResetRequests.$inferInsert>) =>
    ctx.tdb.db
      .update(passwordResetRequests)
      .set(values)
      .where(eq(passwordResetRequests.tokenHash, tokenHashOf(token)));

  async function start(email: string): Promise<PasswordResetStarted> {
    const response = await call('start', { email });
    expect(response.statusCode, response.body).toBe(200);
    return passwordResetStartedSchema.parse(response.json());
  }

  /** A new company whose Admin has asked for a code. */
  async function started() {
    const browser = new Browser(ctx.app);
    const account = await signUpCompany(browser);
    const { token } = await start(account.email);
    return { ...account, browser, token, otp: ctx.email.otpFor(account.email) };
  }

  /** The same, with the code accepted. */
  async function verified() {
    const reset = await started();
    const response = await call('verify', { token: reset.token, otp: reset.otp });
    expect(response.statusCode, response.body).toBe(200);
    return reset;
  }

  const complete = (token: string, newPassword = NEW_PASSWORD) =>
    call('complete', { token, newPassword });

  async function resendLater(token: string) {
    await patch(token, { otpSentAt: secondsAgo(61) });
    return call('resend', { token });
  }

  describe('positive cases', () => {
    it('emails a code, then the new password logs in and the old one does not', async () => {
      const { email, token } = await verified();
      const response = await complete(token);
      expect(response.statusCode, response.body).toBe(204);
      expect((await logIn(email, TEST_PASSWORD)).statusCode).toBe(401);
      expect((await logIn(email, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('ends every session, starts none, and writes the audit row', async () => {
      const { browser, session, token } = await verified();
      const response = await complete(token);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect((await browser.get(authUrl('session'))).statusCode).toBe(401);
      const left = await ctx.tdb.db
        .select()
        .from(sessions)
        .where(eq(sessions.userId, session.user.id));
      expect(left).toEqual([]);
      const audit = await ctx.tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.companyId, session.company.id),
            eq(auditLog.action, 'auth.password.reset'),
          ),
        );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        entityId: session.user.id,
        userId: session.user.id,
        changes: { sessionsEnded: 1 },
      });
    });

    it('sends a new code after 60 seconds, which replaces the old one', async () => {
      const { email, token, otp } = await started();
      const response = await resendLater(token);
      expect(response.statusCode, response.body).toBe(200);
      const fresh = ctx.email.otpFor(email);
      if (fresh !== otp) {
        expect((await call('verify', { token, otp })).statusCode).toBe(422);
      }
      expect((await call('verify', { token, otp: fresh })).statusCode).toBe(200);
    });

    it('lifts a login lock and the forced password change', async () => {
      const { email, session } = await signUpCompany(new Browser(ctx.app));
      await ctx.tdb.db
        .update(user)
        .set({ mustChangePassword: true })
        .where(eq(user.id, session.user.id));
      for (let i = 0; i < 5; i += 1) await logIn(email, 'Wrong-pass-2026');
      expect((await logIn(email, TEST_PASSWORD)).statusCode).toBe(429);

      const { token } = await start(email);
      await call('verify', { token, otp: ctx.email.otpFor(email) });
      await complete(token);
      const response = await logIn(email, NEW_PASSWORD);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ user: { mustChangePassword: false } });
    });
  });

  it('counts the code email for the user and organization', async () => {
    const { session } = await verified();
    await vi.waitFor(async () => {
      const counted = await ctx.tdb.db
        .select({ companyId: emailUsage.companyId, kind: emailUsage.kind })
        .from(emailUsage)
        .where(eq(emailUsage.userId, session.user.id));
      expect(counted).toEqual([{ companyId: session.company.id, kind: 'PASSWORD_RESET' }]);
    });
  });

  describe('negative cases', () => {
    it('answers an unknown email like a known one, sends nothing and accepts no code', async () => {
      const unknown = nextEmail('nobody');
      const known = await started();
      const answer = await start(unknown);
      const knownAnswer = await rowOf(known.token);
      expect(answer).toMatchObject({ email: unknown, resendAfterSeconds: 60 });
      expect(ctx.email.to(unknown)).toEqual([]);

      const row = await rowOf(answer.token);
      expect(row.userId).toBeNull();
      expect(row.otpHash).toHaveLength(knownAnswer.otpHash.length);
      const wrong = await call('verify', { token: answer.token, otp: '123456' });
      const wrongKnown = await call('verify', { token: known.token, otp: wrongOtp(known.otp) });
      expect(wrong.statusCode).toBe(422);
      expect(errorOf(wrong)).toEqual(errorOf(wrongKnown));
      expect((await resendLater(answer.token)).statusCode).toBe(200);
      expect(ctx.email.to(unknown)).toEqual([]);
    });

    it('sends nothing to a switched-off user', async () => {
      const { email, session } = await signUpCompany(new Browser(ctx.app));
      await ctx.tdb.db.update(user).set({ isActive: false }).where(eq(user.id, session.user.id));
      const { token } = await start(email);
      expect(ctx.email.to(email)).toEqual([]);
      expect((await rowOf(token)).userId).toBeNull();
    });

    it('sends nothing to a user of a suspended organization', async () => {
      const { email, session } = await signUpCompany(new Browser(ctx.app));
      await suspend(session.company.id);
      await start(email);
      expect(ctx.email.to(email)).toEqual([]);
    });

    it('refuses a new password before the code is accepted', async () => {
      const { email, token } = await started();
      const response = await complete(token);
      expect(response.statusCode).toBe(422);
      expect(errorOf(response).code).toBe('otp_invalid');
      expect((await logIn(email, TEST_PASSWORD)).statusCode).toBe(200);
    });

    it('refuses even the right code after 5 wrong tries', async () => {
      const { token, otp } = await started();
      for (let i = 0; i < 5; i += 1) {
        expect((await call('verify', { token, otp: wrongOtp(otp) })).statusCode).toBe(422);
      }
      expect((await call('verify', { token, otp })).statusCode).toBe(422);
      expect((await rowOf(token)).verifiedAt).toBeNull();
    });

    it('refuses an expired code', async () => {
      const { token, otp } = await started();
      await patch(token, { otpExpiresAt: secondsAgo(1) });
      expect((await call('verify', { token, otp })).statusCode).toBe(422);
    });

    it('refuses a resend within 60 seconds', async () => {
      const { email, token } = await started();
      const response = await call('resend', { token });
      expect(response.statusCode).toBe(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(ctx.email.to(email)).toHaveLength(1);
    });

    it('shows a short new password under its field and keeps the reset usable', async () => {
      const { token } = await verified();
      const response = await complete(token, 'short');
      expect(response.statusCode).toBe(400);
      expect(fieldPaths(response)).toEqual(['newPassword']);
      expect((await complete(token)).statusCode).toBe(204);
    });

    it('gives the tenant role no rights on the table', async () => {
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const rows = await ctx.tdb.db.execute<{ ok: boolean }>(
          sql`select has_table_privilege('small_erp_app', 'public.password_reset_requests', ${privilege}) as ok`,
        );
        expect(rows[0]?.ok, privilege).toBe(false);
      }
    });
  });

  describe('edge cases', () => {
    it('allows 5 codes per hour, counted the same for an unknown email', async () => {
      const { email } = await signUpCompany(new Browser(ctx.app));
      for (const address of [email, nextEmail('nobody')]) {
        for (let i = 0; i < 5; i += 1) await start(address);
        const sixth = await call('start', { email: address });
        expect(sixth.statusCode).toBe(429);
        expect(errorOf(sixth).code).toBe('rate_limited');
      }
      expect(ctx.email.to(email)).toHaveLength(5);
    });

    it('answers the same when the email could not be sent', async () => {
      const { email } = await signUpCompany(new Browser(ctx.app));
      ctx.email.failWith = new EmailError('mail server down', true);
      await start(email);
      expect(ctx.email.to(email)).toEqual([]);
    });

    it('works once: a second use of the reset is refused', async () => {
      const { email, token } = await verified();
      await complete(token);
      const again = await complete(token, 'Another-pass-2027');
      expect(again.statusCode).toBe(410);
      expect(errorOf(again).code).toBe('password_reset_expired');
      expect((await logIn(email, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('two saves at the same moment change the password once', async () => {
      const { token } = await verified();
      const both = await Promise.all([complete(token), complete(token)]);
      expect(both.map((response) => response.statusCode).sort()).toEqual([204, 410]);
    });

    it('a finished reset ends the other open resets of the email', async () => {
      const first = await verified();
      const second = await start(first.email);
      await call('verify', { token: second.token, otp: ctx.email.otpFor(first.email) });
      await complete(second.token);
      expect((await complete(first.token)).statusCode).toBe(410);
    });

    it('refuses a user switched off after the code was accepted', async () => {
      const { session, token } = await verified();
      await ctx.tdb.db.update(user).set({ isActive: false }).where(eq(user.id, session.user.id));
      expect((await complete(token)).statusCode).toBe(410);
      expect((await rowOf(token)).completedAt).toBeNull();
    });

    it('refuses a reset older than its hour', async () => {
      const { token } = await verified();
      await patch(token, { expiresAt: secondsAgo(1) });
      expect((await complete(token)).statusCode).toBe(410);
    });

    it('answers a repeated verify with success again', async () => {
      const { token, otp } = await verified();
      expect((await call('verify', { token, otp })).statusCode).toBe(200);
    });
  });

  async function suspend(companyId: string): Promise<void> {
    await ctx.tdb.db
      .update(companySubscriptions)
      .set({ suspendedAt: new Date(), suspendedReason: 'Test' })
      .where(eq(companySubscriptions.companyId, companyId));
  }
});

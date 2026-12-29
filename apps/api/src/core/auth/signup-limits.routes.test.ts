/** Sign-up limits per email address and per client IP, and what happens when email fails. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signupRequests } from '../../db/schema/index.js';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import { EmailError } from '../email/email.js';
import { buildTestApp } from '../testing.js';
import {
  call,
  errorOf,
  openSignupApp,
  patchSignup,
  secondsAgo,
  signupRow,
  startBody,
  startByRoute,
  wrongOtp,
  type SignupApp,
} from './signup-test-setup.js';
import { Browser, insertTestSignup, nextEmail } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('sign-up limits (needs the test database)', () => {
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(() => {
    ctx.email.failWith = null;
  });

  const rowsOf = (email: string) =>
    ctx.tdb.db.select().from(signupRequests).where(eq(signupRequests.email, email));

  /** A sign-up of `email` that has already sent `sends` codes, the last one just now. */
  async function earlierSignup(email: string, sends: number): Promise<string> {
    const { token } = await insertTestSignup(ctx.app, { email, verified: false });
    await patchSignup(ctx.tdb, token, { otpSendCount: sends });
    return token;
  }

  const mailDown = () => new EmailError('mail server is down', true);

  describe('positive cases', () => {
    it('lets an address with 9 codes this hour start once more', async () => {
      const email = nextEmail('nine');
      await earlierSignup(email, 5);
      await earlierSignup(email, 4);
      const response = await call(ctx.app, 'start', startBody({ email }));
      expect(response.statusCode, response.body).toBe(200);
    });

    it('frees the allowance once the sends are older than one hour', async () => {
      const email = nextEmail('old');
      for (const token of [await earlierSignup(email, 5), await earlierSignup(email, 5)]) {
        await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(3601) });
      }
      const response = await call(ctx.app, 'start', startBody({ email }));
      expect(response.statusCode, response.body).toBe(200);
    });
  });

  describe('negative cases', () => {
    it('refuses the 11th code of one address within an hour, over all its sign-ups', async () => {
      const email = nextEmail('flood');
      await earlierSignup(email, 5);
      await earlierSignup(email, 5);
      const response = await call(ctx.app, 'start', startBody({ email }));
      expect(response.statusCode).toBe(429);
      expect(errorOf(response).code).toBe('rate_limited');
      const wait = Number(response.headers['retry-after']);
      expect(wait).toBeGreaterThan(3500);
      expect(wait).toBeLessThanOrEqual(3600);
      expect(ctx.email.to(email)).toEqual([]);
      expect(await rowsOf(email)).toHaveLength(2);
    });

    it('applies the hourly cap to a resend too', async () => {
      const email = nextEmail('resend-cap');
      const token = await earlierSignup(email, 1);
      await earlierSignup(email, 5);
      await earlierSignup(email, 4);
      await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(61) });
      const response = await call(ctx.app, 'resend', { token });
      expect(response.statusCode).toBe(429);
      expect(ctx.email.to(email)).toEqual([]);
    });

    it('answers 503 and keeps no sign-up when the email cannot be sent', async () => {
      ctx.email.failWith = mailDown();
      const email = nextEmail('down');
      const response = await call(ctx.app, 'start', startBody({ email }));
      expect(response.statusCode).toBe(503);
      expect(errorOf(response).code).toBe('service_unavailable');
      expect(response.body).not.toContain('mail server is down');
      expect(await rowsOf(email)).toEqual([]);
    });

    it('answers 503 when email is not set up at all', async () => {
      // No injected sender and nothing saved: the real sender refuses every send.
      const app = await buildTestApp({ deps: { db: ctx.tdb.handle } });
      try {
        const email = nextEmail('unset');
        const response = await call(app, 'start', startBody({ email }));
        expect(response.statusCode).toBe(503);
        expect(await rowsOf(email)).toEqual([]);
      } finally {
        await app.close();
      }
    });

    it('limits the start step to 5 calls a minute from one IP', async () => {
      const browser = new Browser(ctx.app);
      const codes: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        codes.push((await call(ctx.app, 'start', {}, browser)).statusCode);
      }
      expect(codes).toEqual([400, 400, 400, 400, 400, 429]);
    });
  });

  describe('edge cases', () => {
    it('gives the send back when a resend email fails, so it can be repeated at once', async () => {
      const { token } = await startByRoute(ctx);
      await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(61) });
      ctx.email.failWith = mailDown();
      const failed = await call(ctx.app, 'resend', { token });
      expect(failed.statusCode).toBe(503);
      expect((await signupRow(ctx.tdb, token)).otpSendCount).toBe(1);
      ctx.email.failWith = null;
      const again = await call(ctx.app, 'resend', { token });
      expect(again.statusCode, again.body).toBe(200);
    });

    it('does not hand out new tries when the new code could not be sent', async () => {
      const { token, otp } = await startByRoute(ctx);
      for (let i = 0; i < 5; i += 1) {
        await call(ctx.app, 'verify', { token, otp: wrongOtp(otp) });
      }
      await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(61) });
      ctx.email.failWith = mailDown();
      await call(ctx.app, 'resend', { token });
      // Otherwise an email outage gives unlimited guesses: each failed resend resets the count.
      expect((await signupRow(ctx.tdb, token)).otpAttempts).toBe(5);
    });
  });
});

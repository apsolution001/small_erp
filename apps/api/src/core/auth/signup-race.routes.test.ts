/** Sign-up requests that arrive at the same moment. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { companies, signupRequests, user } from '../../db/schema/index.js';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import {
  call,
  companiesNamed,
  errorOf,
  openSignupApp,
  organization,
  patchSignup,
  secondsAgo,
  signupRow,
  startBody,
  startByRoute,
  wrongOtp,
  type SignupApp,
} from './signup-test-setup.js';
import { insertTestSignup, nextEmail } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('sign-up races (needs the test database)', () => {
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await ctx.close();
  });

  const statuses = (responses: { statusCode: number }[]) =>
    responses.map((response) => response.statusCode).sort((a, b) => a - b);

  describe('positive cases', () => {
    it('answers several verifies of the right code at once with success', async () => {
      const { token, otp } = await startByRoute(ctx);
      const responses = await Promise.all(
        Array.from({ length: 4 }, () => call(ctx.app, 'verify', { token, otp })),
      );
      expect(statuses(responses)).toEqual([200, 200, 200, 200]);
    });
  });

  describe('negative cases', () => {
    it('never counts more than 5 tries for 20 wrong guesses sent at once', async () => {
      const { token, otp } = await startByRoute(ctx);
      const guess = { token, otp: wrongOtp(otp) };
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => call(ctx.app, 'verify', guess)),
      );
      expect(statuses(responses)).toEqual(Array.from({ length: 20 }, () => 422));
      expect((await signupRow(ctx.tdb, token)).otpAttempts).toBe(5);
      const late = await call(ctx.app, 'verify', { token, otp });
      expect(late.statusCode).toBe(422);
    });
  });

  describe('edge cases', () => {
    it('a double click on the last step makes one organization', async () => {
      const email = nextEmail('double');
      const { token } = await insertTestSignup(ctx.app, { email });
      const body = organization(token);
      const responses = await Promise.all([
        call(ctx.app, 'complete', body),
        call(ctx.app, 'complete', body),
      ]);
      expect(statuses(responses)).toEqual([201, 410]);
      expect(await companiesNamed(ctx.tdb, body.companyName)).toHaveLength(1);
      expect(await ctx.tdb.db.select().from(user).where(eq(user.email, email))).toHaveLength(1);
    });

    it('two sign-ups racing for one email make one user and one company', async () => {
      const email = nextEmail('race');
      const first = await insertTestSignup(ctx.app, { email });
      const second = await insertTestSignup(ctx.app, { email });
      const companyName = `Race ${email}`;
      const responses = await Promise.all(
        [first, second].map(({ token }) =>
          call(ctx.app, 'complete', organization(token, { companyName })),
        ),
      );
      expect(statuses(responses)).toEqual([201, 409]);
      const refused = responses.find((response) => response.statusCode === 409);
      if (!refused) throw new Error('no refusal');
      expect(errorOf(refused).code).toBe('email_taken');
      const made = await ctx.tdb.db.select().from(companies).where(eq(companies.name, companyName));
      expect(made).toHaveLength(1);
    });

    it('two resend clicks at once send one email', async () => {
      const { token, email } = await startByRoute(ctx);
      await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(61) });
      const responses = await Promise.all([
        call(ctx.app, 'resend', { token }),
        call(ctx.app, 'resend', { token }),
      ]);
      expect(statuses(responses)).toEqual([200, 429]);
      expect(ctx.email.to(email)).toHaveLength(2);
      expect((await signupRow(ctx.tdb, token)).otpSendCount).toBe(2);
    });

    it('two starts at once cannot pass the hourly cap of one email', async () => {
      const email = nextEmail('cap-race');
      for (const sends of [5, 4]) {
        const { token } = await insertTestSignup(ctx.app, { email, verified: false });
        await patchSignup(ctx.tdb, token, { otpSendCount: sends });
      }
      const responses = await Promise.all([
        call(ctx.app, 'start', startBody({ email })),
        call(ctx.app, 'start', startBody({ email })),
      ]);
      expect(statuses(responses)).toEqual([200, 429]);
      const rows = await ctx.tdb.db
        .select()
        .from(signupRequests)
        .where(eq(signupRequests.email, email));
      expect(rows).toHaveLength(3);
    });
  });
});

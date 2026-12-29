/** The emailed code of the public sign-up: wrong, expired, replaced and the limits on tries. */
import { OTP_MAX_ATTEMPTS, signupStartedSchema, signupVerifiedSchema } from '@erp/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import {
  call,
  errorOf,
  openSignupApp,
  patchSignup,
  secondsAgo,
  signupRow,
  startByRoute,
  wrongOtp,
  type SignupApp,
} from './signup-test-setup.js';
import { setSignupOtp } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('sign-up code (needs the test database)', () => {
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp();
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await ctx.close();
  });

  const verify = (token: string, otp: string) => call(ctx.app, 'verify', { token, otp });

  /** Resends after the waiting time has passed. */
  async function resendLater(token: string) {
    await patchSignup(ctx.tdb, token, { otpSentAt: secondsAgo(61) });
    return call(ctx.app, 'resend', { token });
  }

  async function expectOtpInvalid(token: string, otp: string): Promise<void> {
    const response = await verify(token, otp);
    expect(response.statusCode, response.body).toBe(422);
    expect(errorOf(response).code).toBe('otp_invalid');
  }

  async function guessWrong(token: string, otp: string, times: number): Promise<void> {
    for (let i = 0; i < times; i += 1) await expectOtpInvalid(token, wrongOtp(otp));
  }

  describe('positive cases', () => {
    it('verifies the right code', async () => {
      const { token, otp } = await startByRoute(ctx);
      const response = await verify(token, otp);
      expect(response.statusCode, response.body).toBe(200);
      expect(signupVerifiedSchema.parse(response.json())).toEqual({ verified: true });
      expect((await signupRow(ctx.tdb, token)).verifiedAt).not.toBeNull();
    });

    it('sends a new code after 60 seconds, which replaces the old one', async () => {
      const { token, email } = await startByRoute(ctx);
      await setSignupOtp(ctx.app, token, '111222');
      const response = await resendLater(token);
      expect(response.statusCode, response.body).toBe(200);
      expect(signupStartedSchema.parse(response.json()).token).toBe(token);
      expect(ctx.email.to(email)).toHaveLength(2);
      const fresh = ctx.email.otpFor(email);
      if (fresh !== '111222') await expectOtpInvalid(token, '111222');
      expect((await verify(token, fresh)).statusCode).toBe(200);
    });
  });

  describe('negative cases', () => {
    it('refuses a wrong code and counts the try', async () => {
      const { token, otp } = await startByRoute(ctx);
      await guessWrong(token, otp, 1);
      const row = await signupRow(ctx.tdb, token);
      expect(row.otpAttempts).toBe(1);
      expect(row.verifiedAt).toBeNull();
    });

    it('refuses the right code once it has expired, without counting a try', async () => {
      const { token, otp } = await startByRoute(ctx);
      await patchSignup(ctx.tdb, token, { otpExpiresAt: secondsAgo(1) });
      await expectOtpInvalid(token, otp);
      expect((await signupRow(ctx.tdb, token)).otpAttempts).toBe(0);
    });

    it('refuses even the right code after 5 wrong tries', async () => {
      const { token, otp } = await startByRoute(ctx);
      await guessWrong(token, otp, 5);
      await expectOtpInvalid(token, otp);
      const row = await signupRow(ctx.tdb, token);
      expect(row.otpAttempts).toBe(OTP_MAX_ATTEMPTS);
      expect(row.verifiedAt).toBeNull();
    });

    it('refuses a resend within 60 seconds and says how long to wait', async () => {
      const { token, email } = await startByRoute(ctx);
      const response = await call(ctx.app, 'resend', { token });
      expect(response.statusCode).toBe(429);
      expect(errorOf(response).code).toBe('rate_limited');
      const wait = Number(response.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
      expect(errorOf(response).details).toEqual({ retryAfterSeconds: wait });
      expect(ctx.email.to(email)).toHaveLength(1);
    });

    it('refuses a resend once the email is verified', async () => {
      const { token, otp, email } = await startByRoute(ctx);
      await verify(token, otp);
      const response = await resendLater(token);
      expect(errorOf(response).code).toBe('not_allowed');
      expect(ctx.email.to(email)).toHaveLength(1);
    });
  });

  describe('edge cases', () => {
    it('still accepts the right code after 4 wrong tries', async () => {
      const { token, otp } = await startByRoute(ctx);
      await guessWrong(token, otp, 4);
      expect((await verify(token, otp)).statusCode).toBe(200);
    });

    it('gives a new code fresh tries after the old one was used up', async () => {
      const { token, otp, email } = await startByRoute(ctx);
      await guessWrong(token, otp, 5);
      expect((await resendLater(token)).statusCode).toBe(200);
      expect((await signupRow(ctx.tdb, token)).otpAttempts).toBe(0);
      expect((await verify(token, ctx.email.otpFor(email))).statusCode).toBe(200);
    });

    it('answers a repeated verify with success again, whatever code is sent', async () => {
      const { token, otp } = await startByRoute(ctx);
      await verify(token, otp);
      expect((await verify(token, otp)).statusCode).toBe(200);
      expect((await verify(token, wrongOtp(otp))).statusCode).toBe(200);
    });

    it('sends 5 codes for one sign-up and refuses the sixth', async () => {
      const { token, email } = await startByRoute(ctx);
      for (let i = 0; i < 4; i += 1) {
        const response = await resendLater(token);
        expect(response.statusCode, response.body).toBe(200);
      }
      const sixth = await resendLater(token);
      expect(sixth.statusCode).toBe(429);
      expect(errorOf(sixth).message).toContain('Start the sign-up again');
      expect(ctx.email.to(email)).toHaveLength(5);
      expect((await signupRow(ctx.tdb, token)).otpSendCount).toBe(5);
    });
  });
});

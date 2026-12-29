/** Where the secrets of a sign-up may not appear: the table, the logs and the audit trail. */
import { sessionResponseSchema } from '@erp/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, signupRequests } from '../../db/schema/index.js';
import { DB_HOOK_TIMEOUT_MS, testDatabaseUrl } from '../../db/testing/test-database.js';
import { buildTestApp, createLogCollector } from '../testing.js';
import {
  call,
  openSignupApp,
  organization,
  signupRow,
  startBody,
  startByRoute,
  tokenHashOf,
  wrongOtp,
  type SignupApp,
} from './signup-test-setup.js';
import { nextEmail, TEST_PASSWORD } from './test-support.js';

/** `otp` as a number of its own, not six digits inside a longer number (a log time). */
const wholeNumber = (otp: string): RegExp => new RegExp(`(?<![0-9])${otp}(?![0-9])`);

describe.skipIf(testDatabaseUrl() === null)('sign-up secrets (needs the test database)', () => {
  const logs = createLogCollector();
  let ctx: SignupApp;

  beforeAll(async () => {
    ctx = await openSignupApp({ env: { LOG_LEVEL: 'info' }, deps: { logStream: logs.stream } });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await ctx.close();
  });

  async function fullSignup() {
    const started = await startByRoute(ctx);
    const { token, otp } = started;
    await call(ctx.app, 'verify', { token, otp: wrongOtp(otp) });
    await call(ctx.app, 'verify', { token, otp });
    const response = await call(ctx.app, 'complete', organization(token));
    expect(response.statusCode, response.body).toBe(201);
    return { ...started, session: sessionResponseSchema.parse(response.json()) };
  }

  describe('positive cases', () => {
    it('stores only hashes of the token, the code and the password', async () => {
      const { token, otp } = await startByRoute(ctx);
      const row = await signupRow(ctx.tdb, token);
      expect(row.tokenHash).toBe(tokenHashOf(token));
      expect(row.otpHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.passwordHash).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
      const stored = JSON.stringify(row);
      expect(stored).not.toContain(token);
      expect(stored).not.toContain(TEST_PASSWORD);
      expect(row.otpHash).not.toBe(otp);
    });

    it('audits the sign-up with what was entered for the company', async () => {
      const { session } = await fullSignup();
      const rows = await ctx.tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.companyId, session.company.id));
      const signup = rows.find((row) => row.action === 'auth.signup');
      expect(signup).toMatchObject({
        userId: session.user.id,
        entityType: 'company',
        entityId: session.company.id,
        changes: { businessType: { to: 'TRADER' }, stateCode: { to: '24' } },
      });
    });
  });

  describe('negative cases', () => {
    it('writes no code, token or password to the logs or the audit trail', async () => {
      logs.lines.length = 0;
      const { token, otp, session } = await fullSignup();
      const audit = await ctx.tdb.db
        .select({ action: auditLog.action, changes: auditLog.changes })
        .from(auditLog)
        .where(eq(auditLog.companyId, session.company.id));
      expect(logs.lines.length).toBeGreaterThan(0);
      for (const text of [JSON.stringify(logs.lines), JSON.stringify(audit)]) {
        expect(text).not.toContain(token);
        expect(text).not.toContain(tokenHashOf(token));
        expect(text).not.toContain(TEST_PASSWORD);
        expect(text).not.toMatch(wholeNumber(otp));
      }
    });

    it('does not let the tenant role read the sign-ups', async () => {
      await startByRoute(ctx);
      const read = ctx.tdb.db.transaction(async (tx) => {
        await tx.execute(sql`set local role small_erp_app`);
        return tx.select().from(signupRequests);
      });
      await expect(read).rejects.toThrow();
    });
  });

  describe('edge cases', () => {
    it('logs the code only in development when email is not set up', async () => {
      const devLogs = createLogCollector();
      const app = await buildTestApp({
        env: { NODE_ENV: 'development', LOG_LEVEL: 'info' },
        deps: { db: ctx.tdb.handle, logStream: devLogs.stream },
      });
      try {
        const body = startBody({ email: nextEmail('dev') });
        const response = await call(app, 'start', body);
        expect(response.statusCode, response.body).toBe(200);
        const logged = devLogs.lines.filter((line) => typeof line.otp === 'string');
        expect(logged).toHaveLength(1);
        expect(logged[0]?.otp).toMatch(/^\d{6}$/);
        expect(JSON.stringify(devLogs.lines)).not.toContain(TEST_PASSWORD);
      } finally {
        await app.close();
      }
    });
  });
});

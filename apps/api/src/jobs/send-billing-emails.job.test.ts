/**
 * The job that sends the billing outbox, on the test database with a fake mailbox: sent, retried,
 * given up, left PENDING while the mailbox is not set up, stale rows dropped, and two workers never
 * sending the same email.
 */
import { addDaysIso, indiaToday } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../core/auth/test-support.js';
import {
  EmailError,
  EmailNotConfiguredError,
  type EmailMessage,
  type EmailSender,
} from '../core/email/email.js';
import { buildTestApp } from '../core/testing.js';
import { billingEmails, companySubscriptions } from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import type { JobContext } from './billing-email-message.js';
import { sendDueBillingEmails } from './send-billing-emails.job.js';

const sent: EmailMessage[] = [];
let tries = 0;
let failure: ((message: EmailMessage) => Error | null) | null = null;

const mailbox: EmailSender = {
  send(message) {
    tries += 1;
    const error = failure?.(message);
    if (error) return Promise.reject(error);
    sent.push(message);
    return Promise.resolve();
  },
};

describe.skipIf(testDatabaseUrl() === null)('send billing emails (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let context: JobContext;
  let companyId: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle, email: mailbox },
    });
    await app.ready();
    context = { app, appUrl: 'https://app.example.com' };
    companyId = (await signUpCompany(new Browser(app), { companyName: 'Mail Co' })).session.company
      .id;
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(billingEmails);
    sent.length = 0;
    tries = 0;
    failure = null;
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function queue(
    reference: string,
    values: Partial<typeof billingEmails.$inferInsert> = {},
  ): Promise<void> {
    await tdb.db.insert(billingEmails).values({
      companyId,
      kind: 'PAYMENT_FAILED',
      reference,
      toEmail: `${reference}@example.com`,
      nextAttemptAt: new Date(Date.now() - 60_000),
      ...values,
    });
  }

  async function row(reference: string) {
    const [found] = await tdb.db
      .select()
      .from(billingEmails)
      .where(eq(billingEmails.reference, reference));
    return found;
  }

  describe('positive cases', () => {
    it('sends every due email once and marks it SENT', async () => {
      await queue('one');
      await queue('two');
      await sendDueBillingEmails(context);
      await sendDueBillingEmails(context);
      expect(sent.map((m) => m.to[0]?.address).sort()).toEqual([
        'one@example.com',
        'two@example.com',
      ]);
      expect(sent[0]?.html).toContain('Mail Co');
      expect((await row('one'))?.status).toBe('SENT');
      expect((await row('one'))?.sentAt).not.toBeNull();
    });
  });

  describe('negative cases', () => {
    it('a failed send stays PENDING with one try used and is not sent again at once', async () => {
      failure = () => new EmailError('server busy', true);
      await queue('busy');
      await sendDueBillingEmails(context);
      expect(await row('busy')).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastError: 'server busy',
      });
      await sendDueBillingEmails(context);
      expect(tries).toBe(1);
    });

    it('the last allowed try gives the email up', async () => {
      failure = () => new EmailError('server busy', true);
      await queue('tired', { attempts: 7 });
      await sendDueBillingEmails(context);
      expect(await row('tired')).toMatchObject({ status: 'FAILED', attempts: 8 });
    });

    it('one bad address does not stop the other emails', async () => {
      failure = (m) =>
        m.to[0]?.address === 'bad@example.com' ? new EmailError('no such user', false) : null;
      await queue('bad', { nextAttemptAt: new Date(Date.now() - 120_000) });
      await queue('good');
      await sendDueBillingEmails(context);
      expect((await row('bad'))?.status).toBe('FAILED');
      expect((await row('good'))?.status).toBe('SENT');
    });

    it('does not send a trial reminder of an organization that has paid since', async () => {
      const ends = addDaysIso(indiaToday(new Date()), 7);
      await tdb.db
        .update(companySubscriptions)
        .set({ trialEndsOn: ends, paidUntil: addDaysIso(ends, 30), billingAnchorDay: 1 })
        .where(eq(companySubscriptions.companyId, companyId));
      await queue(ends, { kind: 'TRIAL_DAY_7', toEmail: 'admin@example.com' });
      await sendDueBillingEmails(context);
      expect(tries).toBe(0);
      expect(await row(ends)).toMatchObject({
        status: 'FAILED',
        lastError: 'Not sent: no longer needed.',
      });
    });
  });

  describe('edge cases', () => {
    it('an unconfigured mailbox stops the run and uses up no try', async () => {
      failure = () => new EmailNotConfiguredError();
      await queue('first');
      await queue('second');
      await sendDueBillingEmails(context);
      expect(tries).toBe(1);
      for (const reference of ['first', 'second']) {
        expect(await row(reference)).toMatchObject({ status: 'PENDING', attempts: 0 });
      }
    });

    it('two workers running together send each email once', async () => {
      for (const reference of ['a', 'b', 'c', 'd', 'e']) await queue(reference);
      await Promise.all([sendDueBillingEmails(context), sendDueBillingEmails(context)]);
      const addresses = sent.map((m) => m.to[0]?.address);
      expect(addresses).toHaveLength(5);
      expect(new Set(addresses).size).toBe(5);
    });

    it('one run sends at most 50 and leaves the rest for the next run', async () => {
      for (let n = 0; n < 51; n += 1) await queue(`bulk-${String(n)}`);
      await sendDueBillingEmails(context);
      expect(sent).toHaveLength(50);
      await sendDueBillingEmails(context);
      expect(sent).toHaveLength(51);
    });
  });
});

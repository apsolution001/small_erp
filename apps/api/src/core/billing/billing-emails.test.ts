/**
 * The billing email outbox: queued once per company, kind and reference, claimed by one worker at a
 * time, and what a failed try changes (retry waits, giving up, a broken mailbox).
 */
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { billingEmails, emailUsage } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { Browser, signUpCompany } from '../auth/test-support.js';
import { EmailError, EmailNotConfiguredError } from '../email/email.js';
import { PASSWORD_UNREADABLE_MESSAGE } from '../email/settings-email-sender.js';
import { buildTestApp } from '../testing.js';
import {
  claimDueBillingEmail,
  dropBillingEmail,
  enqueueBillingEmail,
  failureOutcome,
  isMailboxProblem,
  markBillingEmailFailed,
  markBillingEmailSent,
  MAX_EMAIL_ATTEMPTS,
} from './billing-emails.js';

const NOW = new Date('2027-03-10T06:00:00Z');
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe('failed tries (pure)', () => {
  describe('positive cases', () => {
    it.each([
      [0, 1],
      [1, 5],
      [2, 15],
      [3, 60],
      [4, 180],
      [5, 360],
      [6, 720],
    ])('after %i earlier tries the next one waits %i minutes', (before, minutes) => {
      expect(failureOutcome(new EmailError('busy', true), before, NOW)).toEqual({
        attempts: before + 1,
        lastError: 'busy',
        nextAttemptAt: after(minutes),
      });
    });
  });

  describe('negative cases', () => {
    it('the 8th failure gives the email up', () => {
      expect(MAX_EMAIL_ATTEMPTS).toBe(8);
      expect(failureOutcome(new EmailError('busy', true), 7, NOW)).toEqual({
        status: 'FAILED',
        attempts: 8,
        lastError: 'busy',
      });
    });

    it('a refused address is given up at once', () => {
      expect(failureOutcome(new EmailError('bad address', false), 0, NOW)).toMatchObject({
        status: 'FAILED',
        attempts: 1,
      });
    });
  });

  describe('edge cases', () => {
    it.each([
      new EmailNotConfiguredError(),
      new EmailError('login failed', false, 'EAUTH'),
      new EmailError(PASSWORD_UNREADABLE_MESSAGE, false),
    ])('a broken mailbox uses up no try: %s', (error) => {
      expect(isMailboxProblem(error)).toBe(true);
      const outcome = failureOutcome(error, 7, NOW);
      expect(outcome).toEqual({ lastError: error.message, nextAttemptAt: after(15) });
    });

    it('an ordinary error is retried and its text is cut to 500 characters', () => {
      const outcome = failureOutcome(new Error('x'.repeat(900)), 0, NOW);
      expect(outcome.lastError).toHaveLength(500);
      expect(outcome.status).toBeUndefined();
      expect(isMailboxProblem('boom')).toBe(false);
      expect(failureOutcome('boom', 0, NOW).lastError).toBe('boom');
    });
  });
});

describe.skipIf(testDatabaseUrl() === null)(
  'billing email outbox (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: string;
    let b: string;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      a = (await signUpCompany(new Browser(app))).session.company.id;
      b = (await signUpCompany(new Browser(app))).session.company.id;
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await tdb.db.delete(billingEmails);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const input = (companyId: string, reference = 'ref-1') => ({
      companyId,
      kind: 'PAYMENT_FAILED' as const,
      reference,
      toEmail: 'admin@example.com',
    });

    const rows = () => tdb.db.select().from(billingEmails);

    async function queued(companyId: string, reference: string, nextAttemptAt: Date) {
      await tdb.db.insert(billingEmails).values({ ...input(companyId, reference), nextAttemptAt });
    }

    describe('positive cases', () => {
      it('queues one PENDING row', async () => {
        await enqueueBillingEmail(tdb.db, input(a));
        expect(await rows()).toMatchObject([{ status: 'PENDING', attempts: 0, sentAt: null }]);
      });

      it('claims the oldest due email and leases it for 10 minutes', async () => {
        await queued(a, 'newer', after(-1));
        await queued(a, 'older', after(-60));
        expect((await claimDueBillingEmail(tdb.db, NOW))?.reference).toBe('older');
        const [leased] = await tdb.db
          .select()
          .from(billingEmails)
          .where(eq(billingEmails.reference, 'older'));
        expect(leased?.nextAttemptAt).toEqual(after(10));
      });

      it('marks a claimed email SENT', async () => {
        await queued(a, 'r', after(-1));
        const row = await claimDueBillingEmail(tdb.db, NOW);
        await markBillingEmailSent(tdb.db, row?.id ?? '', NOW);
        expect(await rows()).toMatchObject([{ status: 'SENT', sentAt: NOW, lastError: null }]);
        // Marked twice: counted once.
        await markBillingEmailSent(tdb.db, row?.id ?? '', NOW);
        const counted = await tdb.db.select().from(emailUsage).where(eq(emailUsage.sentAt, NOW));
        expect(counted).toMatchObject([{ companyId: a, userId: null, kind: 'BILLING' }]);
      });
    });

    describe('negative cases', () => {
      it('does not claim an email that is not due, sent or failed', async () => {
        await queued(a, 'later', after(5));
        await tdb.db.insert(billingEmails).values([
          { ...input(a, 'sent'), status: 'SENT', nextAttemptAt: after(-5) },
          { ...input(a, 'failed'), status: 'FAILED', nextAttemptAt: after(-5) },
        ]);
        expect(await claimDueBillingEmail(tdb.db, NOW)).toBeUndefined();
      });

      it('a rolled back transaction leaves no email', async () => {
        await expect(
          tdb.db.transaction(async (tx) => {
            await enqueueBillingEmail(tx, input(a));
            throw new Error('the payment failed');
          }),
        ).rejects.toThrow('the payment failed');
        expect(await rows()).toEqual([]);
      });
    });

    describe('edge cases', () => {
      it('queueing the same email again does nothing, even after it was sent', async () => {
        await enqueueBillingEmail(tdb.db, input(a));
        await tdb.db.update(billingEmails).set({ status: 'SENT' });
        await enqueueBillingEmail(tdb.db, input(a));
        expect(await rows()).toMatchObject([{ status: 'SENT' }]);
      });

      it('another company, reference or kind is another email', async () => {
        await enqueueBillingEmail(tdb.db, input(a));
        await enqueueBillingEmail(tdb.db, input(b));
        await enqueueBillingEmail(tdb.db, input(a, 'ref-2'));
        await enqueueBillingEmail(tdb.db, { ...input(a), kind: 'GST_INVOICE' });
        expect(await rows()).toHaveLength(4);
      });

      it('two workers claiming at the same moment get the one email once', async () => {
        await queued(a, 'only', after(-1));
        const claimed = await Promise.all([
          claimDueBillingEmail(tdb.db, NOW),
          claimDueBillingEmail(tdb.db, NOW),
        ]);
        expect(claimed.filter((row) => row !== undefined)).toHaveLength(1);
      });

      it('a worker that died leaves the email to be claimed after the lease', async () => {
        await queued(a, 'lost', after(-1));
        await claimDueBillingEmail(tdb.db, NOW);
        expect(await claimDueBillingEmail(tdb.db, after(9))).toBeUndefined();
        expect((await claimDueBillingEmail(tdb.db, after(10)))?.reference).toBe('lost');
      });

      it('a finished email is never changed by a late failure or drop', async () => {
        await queued(a, 'done', after(-1));
        const row = await claimDueBillingEmail(tdb.db, NOW);
        if (!row) throw new Error('nothing claimed');
        await markBillingEmailSent(tdb.db, row.id, NOW);
        await markBillingEmailFailed(tdb.db, row, new Error('late'), NOW);
        await dropBillingEmail(tdb.db, row.id, 'late');
        const [stored] = await tdb.db
          .select()
          .from(billingEmails)
          .where(and(eq(billingEmails.companyId, a), eq(billingEmails.reference, 'done')));
        expect(stored).toMatchObject({ status: 'SENT', attempts: 0, lastError: null });
      });
    });
  },
);

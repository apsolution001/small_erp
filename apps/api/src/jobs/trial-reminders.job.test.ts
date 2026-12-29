/**
 * The daily trial reminder job on the test database, run with a fixed clock: days 7, 11 and 13,
 * only the latest one after an outage, never twice, and nobody who should not get one. Trials of
 * this file end around March 2027, so other rows never fall in the job's window.
 */
import { addDaysIso, indiaToday } from '@erp/shared';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../core/auth/test-support.js';
import { buildTestApp } from '../core/testing.js';
import {
  billingEmails,
  companySubscriptions,
  gatewaySubscriptions,
  user,
} from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import { findTrialsToRemind, queueTrialReminders } from './trial-reminders.job.js';

const ENDS = '2027-03-14';
/** 09:00 in India on `date`. */
const morning = (date: string) => new Date(`${date}T03:30:00Z`);

describe.skipIf(testDatabaseUrl() === null)('trial reminders job (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    await app.ready();
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(billingEmails);
    // Organizations of earlier tests leave the window.
    await tdb.db.update(companySubscriptions).set({ trialEndsOn: '2026-01-01' });
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function trial(values: Partial<typeof companySubscriptions.$inferInsert> = {}) {
    const { session, email } = await signUpCompany(new Browser(app));
    const id = session.company.id;
    await tdb.db
      .update(companySubscriptions)
      .set({ trialEndsOn: ENDS, ...values })
      .where(eq(companySubscriptions.companyId, id));
    return { id, email, userId: session.user.id };
  }

  const queuedFor = async (companyId: string) =>
    (await tdb.db.select().from(billingEmails).where(eq(billingEmails.companyId, companyId))).map(
      (row) => row.kind,
    );

  const autoRenewal = (companyId: string, status: string) =>
    tdb.db.insert(gatewaySubscriptions).values({
      companyId,
      gatewaySubscriptionId: `sub_${randomUUID()}`,
      interval: 'MONTHLY',
      seats: 1,
      totalAmount: '236.00',
      status,
    });

  describe('positive cases', () => {
    it('queues the day 7, 11 and 13 reminders to the Admin, one each over the whole trial', async () => {
      const org = await trial();
      const seen: Record<string, number> = {};
      // Day 1 (1 March) to the day after the trial (15 March).
      for (let day = 1; day <= 15; day += 1) {
        await queueTrialReminders(tdb.db, morning(addDaysIso('2027-03-01', day - 1)));
        seen[day] = (await queuedFor(org.id)).length;
      }
      expect([seen[6], seen[7], seen[10], seen[11], seen[12], seen[13], seen[15]]).toEqual([
        0, 1, 1, 2, 2, 3, 3,
      ]);
      const rows = await tdb.db
        .select()
        .from(billingEmails)
        .where(eq(billingEmails.companyId, org.id));
      expect(rows.map((row) => row.kind).sort()).toEqual([
        'TRIAL_DAY_11',
        'TRIAL_DAY_13',
        'TRIAL_DAY_7',
      ]);
      expect(rows.every((row) => row.toEmail === org.email && row.reference === ENDS)).toBe(true);
    });

    it('a halted or cancelled auto-renewal still gets the reminder', async () => {
      const halted = await trial();
      const cancelled = await trial();
      await autoRenewal(halted.id, 'HALTED');
      await autoRenewal(cancelled.id, 'CANCELLED');
      await queueTrialReminders(tdb.db, morning('2027-03-07'));
      expect(await queuedFor(halted.id)).toEqual(['TRIAL_DAY_7']);
      expect(await queuedFor(cancelled.id)).toEqual(['TRIAL_DAY_7']);
    });
  });

  describe('negative cases', () => {
    it.each([
      ['a free organization of the team', { trialKind: 'FREE' }],
      ['a paid organization', { paidUntil: '2027-04-09', billingAnchorDay: 10 }],
      ['a suspended organization', { suspendedAt: new Date(), suspendedReason: 'x' }],
      ['an expired trial', { trialEndsOn: '2027-03-06' }],
    ])('nothing for %s', async (_label, values) => {
      const org = await trial(values);
      await queueTrialReminders(tdb.db, morning('2027-03-07'));
      expect(await queuedFor(org.id)).toEqual([]);
    });

    it.each(['AUTHENTICATED', 'ACTIVE', 'PENDING'])(
      'nothing once auto-renewal is %s',
      async (status) => {
        const org = await trial();
        await autoRenewal(org.id, status);
        await queueTrialReminders(tdb.db, morning('2027-03-07'));
        expect(await queuedFor(org.id)).toEqual([]);
      },
    );

    it('nothing when there is no active Admin to write to', async () => {
      const org = await trial();
      await tdb.db.update(user).set({ isActive: false }).where(eq(user.id, org.userId));
      await queueTrialReminders(tdb.db, morning('2027-03-07'));
      expect(await queuedFor(org.id)).toEqual([]);
    });
  });

  describe('edge cases', () => {
    it('after days without a worker only the latest reminder is queued', async () => {
      const org = await trial();
      await queueTrialReminders(tdb.db, morning('2027-03-12'));
      expect(await queuedFor(org.id)).toEqual(['TRIAL_DAY_11']);
    });

    it('running twice, also at the same moment, queues it once', async () => {
      const org = await trial();
      const now = morning('2027-03-07');
      await Promise.all([queueTrialReminders(tdb.db, now), queueTrialReminders(tdb.db, now)]);
      await queueTrialReminders(tdb.db, now);
      expect(await queuedFor(org.id)).toEqual(['TRIAL_DAY_7']);
    });

    it('the day turns at India midnight, not UTC midnight', async () => {
      const org = await trial();
      // 18:00 UTC on the 6th is still the 6th in India; 19:00 UTC is already the 7th.
      await queueTrialReminders(tdb.db, new Date('2027-03-06T18:00:00Z'));
      expect(await queuedFor(org.id)).toEqual([]);
      expect(indiaToday(new Date('2027-03-06T19:00:00Z'))).toBe('2027-03-07');
      await queueTrialReminders(tdb.db, new Date('2027-03-06T19:00:00Z'));
      expect(await queuedFor(org.id)).toEqual(['TRIAL_DAY_7']);
    });

    it('asking for one company never returns another', async () => {
      const a = await trial();
      await trial();
      const found = await findTrialsToRemind(tdb.db, { from: ENDS, to: ENDS }, a.id);
      expect(found).toEqual([{ companyId: a.id, trialEndsOn: ENDS }]);
    });
  });
});

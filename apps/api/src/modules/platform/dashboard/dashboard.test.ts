/**
 * Master admin dashboard and due list on the test database: exact counts per status (with the
 * 7-day window edges), paying seats, money this month (cancelled payments excluded), and the
 * dashboard's due counts equal to the due list's totals. The organization list's status filter
 * gives the same counts as the dashboard.
 *
 * Statuses are set by writing `company_subscriptions` relative to today's India date (the app uses
 * the real clock).
 */
import {
  addDaysIso,
  indiaToday,
  organizationListResponseSchema,
  platformDashboardSchema,
  platformDueListResponseSchema,
  subscriptionPaymentSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { companySubscriptions } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';

describe.skipIf(testDatabaseUrl() === null)(
  'platform dashboard and due list (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    const today = indiaToday(new Date());
    const ids: Record<string, string> = {};

    async function organization(
      key: string,
      facts: Partial<typeof companySubscriptions.$inferInsert>,
    ): Promise<void> {
      const { session } = await signUpCompany(new Browser(app), { companyName: `Dash ${key}` });
      ids[key] = session.company.id;
      if (Object.keys(facts).length > 0) {
        await tdb.db
          .update(companySubscriptions)
          .set(facts)
          .where(eq(companySubscriptions.companyId, session.company.id));
      }
    }

    const paid = (paidUntilOffset: number, seats: number) => ({
      trialEndsOn: addDaysIso(today, -60),
      paidUntil: addDaysIso(today, paidUntilOffset),
      billingAnchorDay: 1,
      seats,
    });

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);

      await organization('trialSoon', { trialEndsOn: addDaysIso(today, 3) });
      await organization('trialLater', {}); // ends today + 13
      await organization('trialEdgeIn', { trialEndsOn: addDaysIso(today, 6) });
      await organization('trialEdgeOut', { trialEndsOn: addDaysIso(today, 7) });
      await organization('activeSoon', paid(5, 3));
      await organization('activeLater', paid(20, 2));
      await organization('activeEdgeIn', paid(6, 1));
      await organization('activeEdgeOut', paid(7, 1));
      await organization('grace', paid(-3, 4));
      await organization('expired', paid(-8, 6));
      await organization('suspended', {
        ...paid(2, 5),
        suspendedAt: new Date(),
        suspendedReason: 'test',
      });

      // Money this month: one posted (200.00), one posted then cancelled.
      await organization('money', {});
      await organization('moneyCancelled', {});
      const body = {
        kind: 'SUBSCRIPTION',
        seats: 1,
        amount: '200.00',
        receivedOn: today,
        mode: 'CASH',
      };
      const posted = await team.browser.post(
        `/api/platform/organizations/${ids.money ?? ''}/payments`,
        body,
      );
      if (posted.statusCode !== 201) throw new Error(posted.body);
      const toCancel = await team.browser.post(
        `/api/platform/organizations/${ids.moneyCancelled ?? ''}/payments`,
        body,
      );
      if (toCancel.statusCode !== 201) throw new Error(toCancel.body);
      const cancelId = subscriptionPaymentSchema.parse(toCancel.json()).id;
      const cancelled = await team.browser.post(
        `/api/platform/organizations/${ids.moneyCancelled ?? ''}/payments/${cancelId}/cancel`,
        { reason: 'wrong organization' },
      );
      if (cancelled.statusCode !== 200) throw new Error(cancelled.body);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function dashboard() {
      const response = await team.browser.get('/api/platform/dashboard');
      expect(response.statusCode).toBe(200);
      return platformDashboardSchema.parse(response.json());
    }

    async function due(status?: string) {
      const query = status === undefined ? '' : `&status=${status}`;
      const response = await team.browser.get(`/api/platform/payments/due?pageSize=100${query}`);
      expect(response.statusCode).toBe(200);
      return platformDueListResponseSchema.parse(response.json());
    }

    it('counts organizations per status, paying seats and money this month', async () => {
      const d = await dashboard();
      expect(d.today).toBe(today);
      // trial: trialSoon, trialLater, trialEdgeIn, trialEdgeOut, moneyCancelled
      // active: activeSoon, activeLater, activeEdgeIn, activeEdgeOut, money
      expect(d.organizations).toEqual({
        total: 13,
        byStatus: { trial: 5, active: 5, grace: 1, expired: 1, suspended: 1 },
      });
      // active 3 + 2 + 1 + 1 + 1 (money) + grace 4
      expect(d.payingSeats).toBe(12);
      expect(d.moneyThisMonth).toEqual({
        month: today.slice(0, 7),
        amount: '200.00',
        payments: 1,
      });
      expect(d.trialsEndingInSevenDays).toBe(2);
      expect(d.dueInSevenDays).toBe(3);
    });

    it('the due list matches the dashboard and its 7-day window edges', async () => {
      const d = await dashboard();
      const all = await due();
      const trials = await due('trial');
      const active = await due('active');
      const grace = await due('grace');
      expect(trials.total).toBe(d.trialsEndingInSevenDays);
      expect(active.total + grace.total).toBe(d.dueInSevenDays);
      expect(all.total).toBe(trials.total + active.total + grace.total);

      const nameOf = (id: string) => Object.entries(ids).find(([, v]) => v === id)?.[0];
      expect(new Set(all.items.map((row) => nameOf(row.id)))).toEqual(
        new Set(['trialSoon', 'trialEdgeIn', 'activeSoon', 'activeEdgeIn', 'grace']),
      );
      // Soonest due first: grace (overdue) leads.
      expect(nameOf(all.items[0]?.id ?? '')).toBe('grace');
      const dueOns = all.items.map((row) => row.dueOn);
      expect([...dueOns].sort()).toEqual(dueOns);

      const graceRow = all.items.find((row) => row.id === ids.grace);
      expect(graceRow).toMatchObject({
        status: 'grace',
        dueOn: addDaysIso(today, -3),
        graceEndsOn: addDaysIso(today, 4),
        seats: 4,
        monthlyPrice: 400,
      });
      const trialRow = all.items.find((row) => row.id === ids.trialSoon);
      expect(trialRow).toMatchObject({
        status: 'trial',
        dueOn: addDaysIso(today, 3),
        graceEndsOn: null,
      });
    });

    it('the organization list status filter agrees with the dashboard', async () => {
      const d = await dashboard();
      for (const status of ['trial', 'active', 'grace', 'expired', 'suspended'] as const) {
        const list = organizationListResponseSchema.parse(
          (
            await team.browser.get(`/api/platform/organizations?status=${status}&pageSize=100`)
          ).json(),
        );
        expect(list.total, status).toBe(d.organizations.byStatus[status]);
        expect(list.items.every((row) => row.status === status)).toBe(true);
      }
    });
  },
);

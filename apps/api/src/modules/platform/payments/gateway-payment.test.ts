/**
 * `recordGatewayPayment` (a Razorpay charge, called by the signed webhook inside its transaction) on
 * the test database: period rules, GST, one payment per `pay_…` id even when delivered twice or at
 * the same moment, and refusals that write nothing. The clock is passed in, so dates are fixed.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  companies,
  companySubscriptions,
  gatewaySubscriptions,
  platformAuditLog,
  platformBillingSettings,
  subscriptionPayments,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { saveTestBillingSettings } from '../billing-settings/test-support.js';
import { recordGatewayPayment } from './gateway-payment.js';

describe.skipIf(testDatabaseUrl() === null)(
  'Razorpay charges (recordGatewayPayment, needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await saveTestBillingSettings(tdb.db, team.id);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** An organization with its auto-renewal row. */
    async function organization(seats = 1): Promise<{ id: string; rowId: string }> {
      const { session } = await signUpCompany(new Browser(app), { companyName: 'Gateway Co' });
      const [row] = await tdb.db
        .insert(gatewaySubscriptions)
        .values({
          companyId: session.company.id,
          gatewaySubscriptionId: `sub_${randomUUID()}`,
          interval: 'MONTHLY',
          seats,
          totalAmount: '236.00',
          status: 'ACTIVE',
        })
        .returning({ id: gatewaySubscriptions.id });
      return { id: session.company.id, rowId: row?.id ?? '' };
    }

    function charge(
      org: { id: string; rowId: string },
      on: string,
      overrides: { paymentId?: string; seats?: number; amount?: string } = {},
    ) {
      return tdb.db.transaction((tx) =>
        recordGatewayPayment(tx, {
          companyId: org.id,
          gatewaySubscriptionRowId: org.rowId,
          gatewayPaymentId: overrides.paymentId ?? `pay_${randomUUID()}`,
          seats: overrides.seats ?? 1,
          months: 1,
          amount: overrides.amount ?? '236.00',
          receivedOn: on,
          mode: 'CARD',
          // 06:00 UTC is 11:30 in India, the same date.
          now: new Date(`${on}T06:00:00Z`),
        }),
      );
    }

    const paymentsOf = (companyId: string) =>
      tdb.db
        .select()
        .from(subscriptionPayments)
        .where(eq(subscriptionPayments.companyId, companyId))
        .orderBy(subscriptionPayments.periodFrom);

    async function factsOf(companyId: string) {
      const [row] = await tdb.db
        .select()
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, companyId));
      return { paidUntil: row?.paidUntil, anchor: row?.billingAnchorDay, seats: row?.seats };
    }

    const auditsOf = (companyId: string) =>
      tdb.db
        .select()
        .from(platformAuditLog)
        .where(
          and(
            eq(platformAuditLog.companyId, companyId),
            eq(platformAuditLog.action, 'platform.payment.create'),
          ),
        );

    describe('positive cases', () => {
      it('the first charge starts a paid period with a SUB number, GST and a system audit row', async () => {
        const org = await organization();
        const result = await charge(org, '2027-03-10', { paymentId: 'pay_first' });
        expect(result.alreadyRecorded).toBe(false);
        const [row] = await paymentsOf(org.id);
        expect(row).toMatchObject({
          id: result.paymentId,
          periodFrom: '2027-03-10',
          periodTo: '2027-04-09',
          amount: '236.00',
          taxableAmount: '200.00',
          cgstAmount: '18.00',
          sgstAmount: '18.00',
          source: 'RAZORPAY',
          mode: 'CARD',
          gatewayPaymentId: 'pay_first',
          gatewaySubscriptionId: org.rowId,
          reference: 'pay_first',
          createdBy: null,
        });
        expect(row?.number).toMatch(/^SUB-0327-\d{4}$/);
        expect(await factsOf(org.id)).toEqual({ paidUntil: '2027-04-09', anchor: 10, seats: 1 });
        const audits = await auditsOf(org.id);
        expect(audits).toHaveLength(1);
        expect(audits[0]?.platformUserId).toBeNull();
      });

      it('a customer in another state is charged IGST', async () => {
        const org = await organization();
        await tdb.db.update(companies).set({ stateCode: '27' }).where(eq(companies.id, org.id));
        await charge(org, '2027-03-10');
        const [row] = await paymentsOf(org.id);
        expect(row).toMatchObject({ cgstAmount: '0.00', sgstAmount: '0.00', igstAmount: '36.00' });
      });

      it('a renewal charged just before the period ends pays the next period for the same users', async () => {
        const org = await organization(3);
        await charge(org, '2027-03-10', { seats: 3, amount: '413.00' });
        await charge(org, '2027-04-08', { seats: 3, amount: '413.00' });
        const rows = await paymentsOf(org.id);
        expect(rows[1]).toMatchObject({ periodFrom: '2027-04-10', periodTo: '2027-05-09' });
        expect(await factsOf(org.id)).toEqual({ paidUntil: '2027-05-09', anchor: 10, seats: 3 });
      });
    });

    describe('a charge is never refused by a business rule', () => {
      it.each([
        ['fewer', 2, '295.00', 3],
        ['more', 6, '531.00', 6],
      ])(
        'an early renewal for %s users is recorded and the higher number stays in use',
        async (_name, seats, amount, inUse) => {
          const org = await organization(3);
          await charge(org, '2027-03-10', { seats: 3, amount: '413.00' });
          await charge(org, '2027-04-08', { seats, amount });
          const rows = await paymentsOf(org.id);
          expect(rows[1]).toMatchObject({
            seats,
            amount,
            periodFrom: '2027-04-10',
            periodTo: '2027-05-09',
          });
          expect(await factsOf(org.id)).toEqual({
            paidUntil: '2027-05-09',
            anchor: 10,
            seats: inUse,
          });
          const audit = (await auditsOf(org.id)).find((row) => row.entityId === rows[1]?.id);
          expect(audit?.changes?.seats).toEqual({ to: seats });
          expect(audit?.changes?.seatsInUse).toEqual(inUse === seats ? undefined : { to: inUse });
        },
      );
    });

    describe('negative cases', () => {
      it('a charge id already recorded for another organization throws and writes nothing', async () => {
        const a = await organization();
        const b = await organization();
        await charge(a, '2027-03-10', { paymentId: 'pay_cross' });
        await expect(charge(b, '2027-03-10', { paymentId: 'pay_cross' })).rejects.toThrow(
          /another organization/,
        );
        expect(await paymentsOf(b.id)).toEqual([]);
        expect(await factsOf(b.id)).toMatchObject({ paidUntil: null });
      });

      it('without the seller GST details the charge is refused and nothing is written', async () => {
        const org = await organization();
        await tdb.db.delete(platformBillingSettings);
        await expect(charge(org, '2027-03-10')).rejects.toMatchObject({
          code: 'payments_not_configured',
        });
        expect(await paymentsOf(org.id)).toEqual([]);
      });
    });

    describe('edge cases', () => {
      it('the same charge delivered twice is one payment with one number', async () => {
        const org = await organization();
        const first = await charge(org, '2027-03-10', { paymentId: 'pay_twice' });
        const second = await charge(org, '2027-03-10', { paymentId: 'pay_twice' });
        expect(second).toEqual({ paymentId: first.paymentId, alreadyRecorded: true });
        expect(await paymentsOf(org.id)).toHaveLength(1);
        expect(await factsOf(org.id)).toMatchObject({ paidUntil: '2027-04-09' });
        expect(await auditsOf(org.id)).toHaveLength(1);
      });

      it('two deliveries at the same moment record one payment', async () => {
        const org = await organization();
        const results = await Promise.all([
          charge(org, '2027-03-10', { paymentId: 'pay_race' }),
          charge(org, '2027-03-10', { paymentId: 'pay_race' }),
        ]);
        expect(results.map((r) => r.alreadyRecorded).sort()).toEqual([false, true]);
        expect(results[0].paymentId).toBe(results[1].paymentId);
        expect(await paymentsOf(org.id)).toHaveLength(1);
      });

      it('a charge the team cancelled is not recorded again', async () => {
        const org = await organization();
        const first = await charge(org, '2027-03-10', { paymentId: 'pay_cancelled' });
        await tdb.db
          .update(subscriptionPayments)
          .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'mistake' })
          .where(eq(subscriptionPayments.id, first.paymentId));
        const again = await charge(org, '2027-03-10', { paymentId: 'pay_cancelled' });
        expect(again).toEqual({ paymentId: first.paymentId, alreadyRecorded: true });
        expect(await paymentsOf(org.id)).toHaveLength(1);
      });

      it('the first charge of a new subscription in grace starts a new period that day', async () => {
        const org = await organization();
        await charge(org, '2027-03-10');
        const [row] = await tdb.db
          .insert(gatewaySubscriptions)
          .values({
            companyId: org.id,
            gatewaySubscriptionId: `sub_${randomUUID()}`,
            interval: 'MONTHLY',
            seats: 1,
            totalAmount: '236.00',
          })
          .returning({ id: gatewaySubscriptions.id });
        const next = { id: org.id, rowId: row?.id ?? '' };
        // Paid until 9 April; 15 April is inside grace.
        await charge(next, '2027-04-15');
        expect((await paymentsOf(org.id))[1]).toMatchObject({
          periodFrom: '2027-04-15',
          periodTo: '2027-05-14',
        });
        expect(await factsOf(org.id)).toEqual({ paidUntil: '2027-05-14', anchor: 15, seats: 1 });
        // Razorpay charges the next cycle on the same day of the month: no gap, no drift.
        await charge(next, '2027-05-15');
        expect(await factsOf(org.id)).toEqual({ paidUntil: '2027-06-14', anchor: 15, seats: 1 });
      });

      it('a charge dated a moment after today is recorded today', async () => {
        const org = await organization();
        await tdb.db.transaction((tx) =>
          recordGatewayPayment(tx, {
            companyId: org.id,
            gatewaySubscriptionRowId: org.rowId,
            gatewayPaymentId: `pay_${randomUUID()}`,
            seats: 1,
            months: 1,
            amount: '236.00',
            receivedOn: '2027-03-11',
            mode: 'UPI',
            // 23:59:59 in India on 10 March.
            now: new Date('2027-03-10T18:29:59Z'),
          }),
        );
        expect((await paymentsOf(org.id))[0]).toMatchObject({
          receivedOn: '2027-03-10',
          periodFrom: '2027-03-10',
        });
      });

      it('a retried charge of the same subscription in grace continues the old period', async () => {
        const org = await organization();
        await charge(org, '2027-03-10');
        // Paid until 9 April; grace runs to 16 April.
        await charge(org, '2027-04-16');
        const rows = await paymentsOf(org.id);
        expect(rows[1]).toMatchObject({ periodFrom: '2027-04-10', periodTo: '2027-05-09' });
        expect(await factsOf(org.id)).toMatchObject({ anchor: 10 });
      });

      it('a charge after grace starts a new period on the day it was received', async () => {
        const org = await organization();
        await charge(org, '2027-03-10');
        await charge(org, '2027-04-20');
        const rows = await paymentsOf(org.id);
        expect(rows[1]).toMatchObject({ periodFrom: '2027-04-20', periodTo: '2027-05-19' });
        expect(await factsOf(org.id)).toEqual({ paidUntil: '2027-05-19', anchor: 20, seats: 1 });
      });
    });
  },
);

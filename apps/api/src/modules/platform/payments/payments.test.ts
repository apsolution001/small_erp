/**
 * Master admin subscription payments on the test database: record (SUB-MMYY-NNNN number, period,
 * paid until, renewal day, seats), the quote giving the same answer as the save, extra users
 * pro-rata, cancel of the latest payment only with the facts worked out again, the refused cases,
 * and the receipt PDF (a recording fake renderer; another organization's id is 404).
 *
 * The app runs on the real clock, so dates are relative to today's India date.
 */
import {
  addDaysIso,
  apiErrorBodySchema,
  indiaToday,
  isoDateParts,
  nextPeriod,
  platformPaymentListResponseSchema,
  platformPaymentQuoteSchema,
  proRataExtraSeats,
  subscriptionPaymentSchema,
  type PlatformPaymentQuote,
  type SubscriptionPayment,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import { AppError } from '../../../core/http/app-error.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  companySubscriptions,
  platformAuditLog,
  subscriptionPayments,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { saveTestBillingSettings } from '../billing-settings/test-support.js';
import { renderSubscriptionReceiptPdf } from './receipt/subscription-receipt.js';

const FAKE_PDF = Buffer.from('%PDF-1.7 fake');

function recordingRenderer(): PdfRenderer & { pages: string[] } {
  const renderer = {
    pages: [] as string[],
    render(html: string) {
      renderer.pages.push(html);
      return Promise.resolve(FAKE_PDF);
    },
    close: () => Promise.resolve(),
  };
  return renderer;
}

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

/** A price with 18% GST on top, rounded half-up to the paisa (the expected amount of a quote). */
function withGst(price: string): string {
  const paise = Math.round(Number(price) * 100);
  return ((paise + Math.round((paise * 18) / 100)) / 100).toFixed(2);
}

function mmyy(date: string): string {
  return `${date.slice(5, 7)}${date.slice(2, 4)}`;
}

describe.skipIf(testDatabaseUrl() === null)(
  'platform subscription payments (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    const renderer = recordingRenderer();
    const today = indiaToday(new Date());

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, pdf: renderer },
      });
      await app.ready();
      team = await signInPlatformUser(app);
      await saveTestBillingSettings(tdb.db, team.id);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(() => {
      renderer.pages.length = 0;
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A new organization in its 1-seat trial. */
    async function newOrganization(name: string): Promise<{ id: string; browser: Browser }> {
      const browser = new Browser(app);
      const { session } = await signUpCompany(browser, { companyName: name });
      return { id: session.company.id, browser };
    }

    const paymentsUrl = (orgId: string) => `/api/platform/organizations/${orgId}/payments`;

    async function quote(
      orgId: string,
      query: { kind: string; seats: number; months?: number; receivedOn?: string },
    ): Promise<LightMyRequestResponse> {
      const params = new URLSearchParams({
        kind: query.kind,
        seats: String(query.seats),
        months: String(query.months ?? 1),
        ...(query.receivedOn === undefined ? {} : { receivedOn: query.receivedOn }),
      });
      return team.browser.get(`${paymentsUrl(orgId)}/quote?${params.toString()}`);
    }

    function pay(
      orgId: string,
      body: {
        kind: string;
        seats: number;
        months?: number;
        amount: string;
        receivedOn: string;
        mode?: string;
      },
    ): Promise<LightMyRequestResponse> {
      return team.browser.post(paymentsUrl(orgId), {
        mode: 'UPI',
        reference: 'UTR123',
        note: 'internal note',
        ...body,
      });
    }

    async function payOk(
      orgId: string,
      body: Parameters<typeof pay>[1],
    ): Promise<SubscriptionPayment> {
      const response = await pay(orgId, body);
      expect(response.statusCode, response.body).toBe(201);
      return subscriptionPaymentSchema.parse(response.json());
    }

    function cancel(orgId: string, paymentId: string, reason = 'Entered twice') {
      return team.browser.post(`${paymentsUrl(orgId)}/${paymentId}/cancel`, { reason });
    }

    async function facts(orgId: string) {
      const [row] = await tdb.db
        .select()
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, orgId));
      if (!row) throw new Error('no subscription row');
      return {
        paidUntil: row.paidUntil,
        billingAnchorDay: row.billingAnchorDay,
        seats: row.seats,
      };
    }

    describe('first subscription payment', () => {
      it('quote and save agree; SUB number, period, paid until, renewal day and seats', async () => {
        const org = await newOrganization('First Pay Co');
        const quoted = await quote(org.id, { kind: 'SUBSCRIPTION', seats: 3 });
        expect(quoted.statusCode, quoted.body).toBe(200);
        const q: PlatformPaymentQuote = platformPaymentQuoteSchema.parse(quoted.json());
        const expectedTo = nextPeriod({ anchorDay: isoDateParts(today).day, from: today }).to;
        expect(q).toEqual({
          kind: 'SUBSCRIPTION',
          seats: 3,
          months: 1,
          amount: '413.00',
          taxableAmount: '350.00',
          gstAmount: '63.00',
          receivedOn: today,
          periodFrom: today,
          periodTo: expectedTo,
          monthlyPrice: 350,
          currentSeats: 1,
          startsNewPeriod: true,
          proRata: null,
        });

        const saved = await payOk(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 3,
          amount: q.amount,
          receivedOn: today,
        });
        expect(saved.number).toMatch(new RegExp(`^SUB-${mmyy(today)}-\\d{4}$`));
        expect(saved).toMatchObject({
          kind: 'SUBSCRIPTION',
          seats: 3,
          periodFrom: q.periodFrom,
          periodTo: q.periodTo,
          amount: '413.00',
          taxableAmount: '350.00',
          gstAmount: '63.00',
          status: 'POSTED',
          source: 'MANUAL',
          mode: 'UPI',
          reference: 'UTR123',
        });
        expect(await facts(org.id)).toEqual({
          paidUntil: expectedTo,
          billingAnchorDay: isoDateParts(today).day,
          seats: 3,
        });

        const [audit] = await tdb.db
          .select()
          .from(platformAuditLog)
          .where(
            and(
              eq(platformAuditLog.action, 'platform.payment.create'),
              eq(platformAuditLog.entityId, saved.id),
            ),
          );
        expect(audit).toMatchObject({ companyId: org.id, platformUserId: team.id });
        expect(audit?.changes).toMatchObject({
          suggestedAmount: { to: q.amount },
          amount: { to: '413.00' },
        });

        // The organization now sees itself as active with 3 seats.
        const detail = await team.browser.get(`/api/platform/organizations/${org.id}`);
        expect(detail.json()).toMatchObject({
          subscription: { status: 'active', seats: 3, planName: 'Team', paidUntil: expectedTo },
        });
      });

      it('numbers are a sequence per received month', async () => {
        const org = await newOrganization('Numbering Co');
        const first = await payOk(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: today,
        });
        const second = await payOk(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: today,
        });
        const n1 = Number(first.number.slice(-4));
        const n2 = Number(second.number.slice(-4));
        expect(n2).toBe(n1 + 1);
        // Paid early: the second continues right after the first.
        expect(second.periodFrom).toBe(addDaysIso(first.periodTo, 1));
      });

      it('two payments saved at the same moment queue: consecutive periods, distinct numbers', async () => {
        const org = await newOrganization('Parallel Pay Co');
        const body = { kind: 'SUBSCRIPTION', seats: 1, amount: '200.00', receivedOn: today };
        const results = await Promise.all([
          pay(org.id, body),
          pay(org.id, body),
          pay(org.id, body),
        ]);
        expect(results.map((r) => r.statusCode)).toEqual([201, 201, 201]);
        const saved = results
          .map((r) => subscriptionPaymentSchema.parse(r.json()))
          .sort((x, y) => (x.periodFrom < y.periodFrom ? -1 : 1));
        expect(new Set(saved.map((p) => p.number)).size).toBe(3);
        expect(saved[1]?.periodFrom).toBe(addDaysIso(saved[0]?.periodTo ?? '', 1));
        expect(saved[2]?.periodFrom).toBe(addDaysIso(saved[1]?.periodTo ?? '', 1));
        expect((await facts(org.id)).paidUntil).toBe(saved[2]?.periodTo);
      });

      it('12 months: the amount and period of a yearly payment', async () => {
        const org = await newOrganization('Yearly Co');
        const q = platformPaymentQuoteSchema.parse(
          (await quote(org.id, { kind: 'SUBSCRIPTION', seats: 5, months: 12 })).json(),
        );
        expect(q.amount).toBe('5664.00');
        expect(q.taxableAmount).toBe('4800.00');
        expect(q.periodTo).toBe(
          nextPeriod({ anchorDay: isoDateParts(today).day, from: today, months: 12 }).to,
        );
      });
    });

    describe('chain: extra users, early renewal, cancel latest only', () => {
      it('applies and unwinds every step', async () => {
        const org = await newOrganization('Chain Co');
        const startedOn = addDaysIso(today, -10);
        const first = await payOk(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 3,
          amount: '350.00',
          receivedOn: startedOn,
        });
        expect(first.number).toMatch(new RegExp(`^SUB-${mmyy(startedOn)}-`));
        const anchor = isoDateParts(startedOn).day;
        expect(await facts(org.id)).toEqual({
          paidUntil: first.periodTo,
          billingAnchorDay: anchor,
          seats: 3,
        });

        // Extra users 3 → 6 today: pro-rata for the rest of the running period.
        const expected = proRataExtraSeats({
          currentSeats: 3,
          newSeats: 6,
          period: { from: first.periodFrom, to: first.periodTo },
          effectiveOn: today,
        });
        const q = platformPaymentQuoteSchema.parse(
          (await quote(org.id, { kind: 'EXTRA_SEATS', seats: 6 })).json(),
        );
        expect(q).toMatchObject({
          kind: 'EXTRA_SEATS',
          seats: 6,
          amount: withGst(expected.amount),
          taxableAmount: expected.amount,
          periodFrom: today,
          periodTo: first.periodTo,
          currentSeats: 3,
          startsNewPeriod: false,
          proRata: {
            monthlyDifference: 100,
            days: expected.days,
            periodDays: expected.periodDays,
          },
        });
        const extra = await payOk(org.id, {
          kind: 'EXTRA_SEATS',
          seats: 6,
          amount: q.amount,
          receivedOn: today,
        });
        expect(extra).toMatchObject({ periodFrom: today, periodTo: first.periodTo, seats: 6 });
        expect(await facts(org.id)).toEqual({
          paidUntil: first.periodTo,
          billingAnchorDay: anchor,
          seats: 6,
        });

        // Early renewal for a period not started: must keep today's 6 users.
        const fewer = await pay(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 3,
          amount: '350.00',
          receivedOn: today,
        });
        expect(fewer.statusCode).toBe(409);
        expect(errorOf(fewer).code).toBe('not_allowed');
        const second = await payOk(org.id, {
          kind: 'SUBSCRIPTION',
          seats: 6,
          months: 2,
          amount: '900.00',
          receivedOn: today,
        });
        expect(second.periodFrom).toBe(addDaysIso(first.periodTo, 1));
        expect(second.periodTo).toBe(
          nextPeriod({ anchorDay: anchor, from: second.periodFrom, months: 2 }).to,
        );
        expect(await facts(org.id)).toEqual({
          paidUntil: second.periodTo,
          billingAnchorDay: anchor,
          seats: 6,
        });

        // Extra users now refused: the next period is already paid.
        const moreNow = await quote(org.id, { kind: 'EXTRA_SEATS', seats: 7 });
        expect(moreNow.statusCode).toBe(409);

        // Only the latest can be cancelled.
        const notLatest = await cancel(org.id, first.id);
        expect(notLatest.statusCode).toBe(409);
        expect(errorOf(notLatest).message).toContain(second.number);
        const extraBlocked = await cancel(org.id, extra.id);
        expect(extraBlocked.statusCode).toBe(409);

        const cancelledSecond = await cancel(org.id, second.id);
        expect(cancelledSecond.statusCode, cancelledSecond.body).toBe(200);
        expect(subscriptionPaymentSchema.parse(cancelledSecond.json())).toMatchObject({
          status: 'CANCELLED',
          cancelReason: 'Entered twice',
        });
        // The second period had not started: seats stay.
        expect(await facts(org.id)).toEqual({
          paidUntil: first.periodTo,
          billingAnchorDay: anchor,
          seats: 6,
        });
        const again = await cancel(org.id, second.id);
        expect(again.statusCode).toBe(409);
        expect(errorOf(again).message).toBe('This payment is already cancelled.');

        // The first still has extra users inside it.
        const firstBlocked = await cancel(org.id, first.id);
        expect(firstBlocked.statusCode).toBe(409);
        expect(errorOf(firstBlocked).message).toContain(extra.number);

        expect((await cancel(org.id, extra.id)).statusCode).toBe(200);
        expect(await facts(org.id)).toEqual({
          paidUntil: first.periodTo,
          billingAnchorDay: anchor,
          seats: 3,
        });

        expect((await cancel(org.id, first.id)).statusCode).toBe(200);
        expect(await facts(org.id)).toEqual({ paidUntil: null, billingAnchorDay: null, seats: 1 });

        const audits = await tdb.db
          .select({ action: platformAuditLog.action })
          .from(platformAuditLog)
          .where(eq(platformAuditLog.companyId, org.id));
        const actions = audits.map((a) => a.action);
        expect(actions.filter((a) => a === 'platform.payment.create')).toHaveLength(3);
        expect(actions.filter((a) => a === 'platform.payment.cancel')).toHaveLength(3);

        // Cancel-only table: rows are kept.
        const rows = await tdb.db
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.companyId, org.id));
        expect(rows.map((r) => r.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
      });
    });

    describe('refused cases', () => {
      let trialOrg: { id: string };
      let paidOrg: { id: string };

      beforeAll(async () => {
        trialOrg = await newOrganization('Refused Trial Co');
        paidOrg = await newOrganization('Refused Paid Co');
        await payOk(paidOrg.id, {
          kind: 'SUBSCRIPTION',
          seats: 4,
          amount: '400.00',
          receivedOn: today,
        });
      });

      it('a received date after today is a field error', async () => {
        const response = await pay(trialOrg.id, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: addDaysIso(today, 1),
        });
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).code).toBe('validation_failed');
        expect(JSON.stringify(errorOf(response).details)).toContain('receivedOn');
      });

      it('extra users without a running paid period', async () => {
        const response = await pay(trialOrg.id, {
          kind: 'EXTRA_SEATS',
          seats: 2,
          amount: '50.00',
          receivedOn: today,
        });
        expect(response.statusCode).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
      });

      it('extra users that are fewer, equal, or the same price', async () => {
        for (const seats of [3, 4, 5]) {
          const response = await pay(paidOrg.id, {
            kind: 'EXTRA_SEATS',
            seats,
            amount: '1.00',
            receivedOn: today,
          });
          expect(response.statusCode, String(seats)).toBe(409);
          expect(errorOf(response).code).toBe('not_allowed');
        }
      });

      it('a zero or negative amount, 0 or 13 months, 0 seats', async () => {
        for (const body of [
          { kind: 'SUBSCRIPTION', seats: 1, amount: '0', receivedOn: today },
          { kind: 'SUBSCRIPTION', seats: 1, amount: '-5', receivedOn: today },
          { kind: 'SUBSCRIPTION', seats: 1, months: 0, amount: '200', receivedOn: today },
          { kind: 'SUBSCRIPTION', seats: 1, months: 13, amount: '200', receivedOn: today },
          { kind: 'SUBSCRIPTION', seats: 0, amount: '200', receivedOn: today },
        ]) {
          const response = await pay(trialOrg.id, body);
          expect(response.statusCode, JSON.stringify(body)).toBe(400);
        }
      });

      it('an unknown organization is 404; a payment of another organization is 404 on cancel', async () => {
        const unknown = await pay(randomUUID(), {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: today,
        });
        expect(unknown.statusCode).toBe(404);
        const [paidPayment] = await tdb.db
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.companyId, paidOrg.id));
        const crossed = await cancel(trialOrg.id, paidPayment?.id ?? '');
        expect(crossed.statusCode).toBe(404);
        const [still] = await tdb.db
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.id, paidPayment?.id ?? ''));
        expect(still?.status).toBe('POSTED');
      });

      it('the free seat change: 4 -> 5 allowed, 5 -> 6 refused', async () => {
        const seatsUrl = `/api/platform/organizations/${paidOrg.id}/seats`;
        const ok = await team.browser.post(seatsUrl, { seats: 5 });
        expect(ok.statusCode, ok.body).toBe(200);
        expect(ok.json()).toMatchObject({ seats: 5, monthlyPrice: 400 });
        const costs = await team.browser.post(seatsUrl, { seats: 6 });
        expect(costs.statusCode).toBe(409);
        expect(errorOf(costs).code).toBe('not_allowed');
        expect(
          (
            await team.browser.post(`/api/platform/organizations/${trialOrg.id}/seats`, {
              seats: 2,
            })
          ).statusCode,
        ).toBe(409);
      });
    });

    describe('lists and receipt PDF', () => {
      it('lists by organization; the org list contains only that organization', async () => {
        const a = await newOrganization('List A Co');
        const b = await newOrganization('List B Co');
        await payOk(a.id, { kind: 'SUBSCRIPTION', seats: 1, amount: '200.00', receivedOn: today });
        await payOk(b.id, { kind: 'SUBSCRIPTION', seats: 2, amount: '250.00', receivedOn: today });
        const listA = platformPaymentListResponseSchema.parse(
          (await team.browser.get(paymentsUrl(a.id))).json(),
        );
        expect(listA.items.map((p) => p.organization.id)).toEqual([a.id]);
        const all = platformPaymentListResponseSchema.parse(
          (await team.browser.get('/api/platform/payments?pageSize=100')).json(),
        );
        const ids = new Set(all.items.map((p) => p.organization.id));
        expect(ids.has(a.id) && ids.has(b.id)).toBe(true);
      });

      it('renders the receipt with its number; another organization is 404', async () => {
        const a = await newOrganization('Receipt A Co');
        const b = await newOrganization('Receipt B Co');
        const payment = await payOk(a.id, {
          kind: 'SUBSCRIPTION',
          seats: 3,
          amount: '350.00',
          receivedOn: today,
        });
        const response = await team.browser.get(`/api/platform/payments/${payment.id}/receipt.pdf`);
        expect(response.statusCode).toBe(200);
        expect(response.headers['content-type']).toBe('application/pdf');
        expect(response.headers['content-disposition']).toContain(`${payment.number}.pdf`);
        expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);
        expect(renderer.pages).toHaveLength(1);
        expect(renderer.pages[0]).toContain(payment.number);
        expect(renderer.pages[0]).toContain('Receipt A Co');
        expect(renderer.pages[0]).not.toContain('Receipt B Co');
        expect(renderer.pages[0]).not.toContain('CANCELLED');

        // The renderer itself refuses a payment under the wrong organization.
        await expect(
          renderSubscriptionReceiptPdf(app, { paymentId: payment.id, companyId: b.id }),
        ).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === 'not_found');

        const unknown = await team.browser.get(
          `/api/platform/payments/${randomUUID()}/receipt.pdf`,
        );
        expect(unknown.statusCode).toBe(404);
        // An organization session cannot fetch a receipt.
        const orgTry = await a.browser.get(`/api/platform/payments/${payment.id}/receipt.pdf`);
        expect(orgTry.statusCode).toBe(401);
        expect(renderer.pages).toHaveLength(1);
      });

      it('a cancelled receipt carries the CANCELLED watermark', async () => {
        const a = await newOrganization('Receipt Cancel Co');
        const payment = await payOk(a.id, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: today,
        });
        expect((await cancel(a.id, payment.id)).statusCode).toBe(200);
        const response = await team.browser.get(`/api/platform/payments/${payment.id}/receipt.pdf`);
        expect(response.statusCode).toBe(200);
        expect(renderer.pages[0]).toContain('CANCELLED');
      });
    });
  },
);

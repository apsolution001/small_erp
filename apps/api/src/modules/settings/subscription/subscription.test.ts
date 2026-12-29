/**
 * Settings → Subscription (`GET /api/settings/subscription`) on the test database: each
 * organization sees only its own summary and payments (a company id in the query is ignored), the
 * team's internal fields (reference, note, cancel reason, who entered it) are never sent, and the
 * route needs `masters.company.view`.
 */
import {
  addDaysIso,
  apiErrorBodySchema,
  indiaToday,
  subscriptionOverviewSchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import { buildTestApp } from '../../../core/testing.js';
import { companySubscriptions } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  setTestSeats,
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../users/test-support.js';
import { saveTestBillingSettings } from '../../platform/billing-settings/test-support.js';

const URL = '/api/settings/subscription';
const FAKE_PDF = Buffer.from('%PDF-1.7 fake');
const receiptUrl = (paymentId: string) => `${URL}/payments/${paymentId}/receipt.pdf`;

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
const ORG_PAYMENT_KEYS = [
  'amount',
  'gstAmount',
  'id',
  'kind',
  'mode',
  'number',
  'periodFrom',
  'periodTo',
  'receivedOn',
  'seats',
  'status',
  'taxableAmount',
];

describe.skipIf(testDatabaseUrl() === null)(
  'settings subscription (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: SignedInUser;
    let b: SignedInUser;
    let paymentNumbers: string[];
    let paymentIds: string[];
    const renderer = recordingRenderer();

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, pdf: renderer },
      });
      await app.ready();
      team = await signInPlatformUser(app);
      await saveTestBillingSettings(tdb.db, team.id);
      a = await signUpAdmin(app, 'Subscriber A');
      b = await signUpAdmin(app, 'Subscriber B');
      const today = indiaToday(new Date());
      const payments = `/api/platform/organizations/${a.session.company.id}/payments`;
      // signUpAdmin gave A 100 seats; a first payment may set any count.
      const first = await team.browser.post(payments, {
        kind: 'SUBSCRIPTION',
        seats: 3,
        amount: '350.00',
        receivedOn: today,
        mode: 'BANK',
        reference: 'UTR-SECRET-REF',
        note: 'Internal team note',
      });
      if (first.statusCode !== 201) throw new Error(first.body);
      const second = await team.browser.post(payments, {
        kind: 'SUBSCRIPTION',
        seats: 3,
        amount: '350.00',
        receivedOn: today,
        mode: 'UPI',
      });
      if (second.statusCode !== 201) throw new Error(second.body);
      const secondBody = second.json<{ id: string; number: string }>();
      const cancelled = await team.browser.post(`${payments}/${secondBody.id}/cancel`, {
        reason: 'Secret cancel reason',
      });
      if (cancelled.statusCode !== 200) throw new Error(cancelled.body);
      const firstBody = first.json<{ id: string; number: string }>();
      paymentNumbers = [firstBody.number, secondBody.number];
      paymentIds = [firstBody.id, secondBody.id];
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    it('shows the organization its own summary and payments, without internal fields', async () => {
      const response = await a.browser.get(URL);
      expect(response.statusCode).toBe(200);
      const overview = subscriptionOverviewSchema.parse(response.json());
      expect(overview.subscription).toMatchObject({
        status: 'active',
        access: 'full',
        seats: 3,
        seatsUsed: 1,
        monthlyPrice: 350,
        planName: 'Team',
      });
      expect(overview.payments.map((p) => p.number).sort()).toEqual([...paymentNumbers].sort());
      expect(overview.payments.map((p) => p.status).sort()).toEqual(['CANCELLED', 'POSTED']);
      for (const payment of response.json<{ payments: Record<string, unknown>[] }>().payments) {
        expect(Object.keys(payment).sort()).toEqual(ORG_PAYMENT_KEYS);
      }
      expect(response.body).not.toContain('UTR-SECRET-REF');
      expect(response.body).not.toContain('Internal team note');
      expect(response.body).not.toContain('Secret cancel reason');
      expect(response.body).not.toContain(team.id);
    });

    it('every payment carries its GST split of the amount received', async () => {
      const overview = subscriptionOverviewSchema.parse((await a.browser.get(URL)).json());
      // 350.00 received, GST included: 350 / 1.18 = 296.61 taxable, 53.39 GST.
      expect(overview.payments).toHaveLength(2);
      for (const payment of overview.payments) {
        expect(payment).toMatchObject({
          amount: '350.00',
          taxableAmount: '296.61',
          gstAmount: '53.39',
        });
      }
    });

    it('another organization sees only its own (a company id in the query is ignored)', async () => {
      const response = await b.browser.get(`${URL}?companyId=${a.session.company.id}`);
      expect(response.statusCode).toBe(200);
      const overview = subscriptionOverviewSchema.parse(response.json());
      expect(overview.payments).toEqual([]);
      expect(overview.subscription).toMatchObject({ status: 'trial', paidUntil: null });
      for (const number of paymentNumbers) expect(response.body).not.toContain(number);
    });

    it('403 without masters.company.view; Staff (who has it) may read; anonymous 401', async () => {
      const role = await a.browser.post('/api/settings/roles', {
        name: 'Units only',
        permissions: ['masters.uom.view'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const limited = await signInWithRole(app, a, 'Units only');
      const refused = await limited.browser.get(URL);
      expect(refused.statusCode).toBe(403);
      expect(apiErrorBodySchema.parse(refused.json()).error.code).toBe('forbidden');

      const staff = await signInWithRole(app, a, 'Staff');
      expect((await staff.browser.get(URL)).statusCode).toBe(200);

      expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    });

    describe('receipt PDF (GET .../payments/:id/receipt.pdf)', () => {
      it('the organization downloads its own receipts, cancelled ones watermarked', async () => {
        renderer.pages.length = 0;
        const [postedId = '', cancelledId = ''] = paymentIds;
        const posted = await a.browser.get(receiptUrl(postedId));
        expect(posted.statusCode, posted.body).toBe(200);
        expect(posted.headers['content-type']).toBe('application/pdf');
        expect(posted.headers['content-disposition']).toContain(`${paymentNumbers[0] ?? ''}.pdf`);
        expect(renderer.pages[0]).toContain('Subscriber A');
        expect(renderer.pages[0]).not.toContain('CANCELLED');
        const cancelled = await a.browser.get(receiptUrl(cancelledId));
        expect(cancelled.statusCode).toBe(200);
        expect(renderer.pages[1]).toContain('CANCELLED');
      });

      it("another organization's payment is 404 and is never rendered", async () => {
        renderer.pages.length = 0;
        for (const id of paymentIds) {
          const response = await b.browser.get(receiptUrl(id));
          expect(response.statusCode).toBe(404);
          expect(apiErrorBodySchema.parse(response.json()).error.code).toBe('not_found');
        }
        expect(renderer.pages).toEqual([]);
      });

      it('needs masters.company.view; anonymous 401; still open when expired', async () => {
        const [postedId = ''] = paymentIds;
        await setTestSeats(app, a.session.company.id, 100);
        const staff = await signInWithRole(app, a, 'Staff');
        expect((await staff.browser.get(receiptUrl(postedId))).statusCode).toBe(200);
        expect((await app.inject({ method: 'GET', url: receiptUrl(postedId) })).statusCode).toBe(
          401,
        );

        const role = await a.browser.post('/api/settings/roles', {
          name: 'Units viewer',
          permissions: ['masters.uom.view'],
        });
        expect(role.statusCode, role.body).toBe(201);
        const noView = await signInWithRole(app, a, 'Units viewer');
        expect((await noView.browser.get(receiptUrl(postedId))).statusCode).toBe(403);

        const expired = await signUpAdmin(app, 'Expired Subscriber');
        const id = expired.session.company.id;
        const today = indiaToday(new Date());
        const pay = await team.browser.post(`/api/platform/organizations/${id}/payments`, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '200.00',
          receivedOn: addDaysIso(today, -60),
          mode: 'CASH',
        });
        expect(pay.statusCode, pay.body).toBe(201);
        await tdb.db
          .update(companySubscriptions)
          .set({ trialEndsOn: addDaysIso(today, -60) })
          .where(eq(companySubscriptions.companyId, id));
        const overview = subscriptionOverviewSchema.parse((await expired.browser.get(URL)).json());
        expect(overview.subscription.status).toBe('expired');
        const [payment] = overview.payments;
        expect((await expired.browser.get(receiptUrl(payment?.id ?? ''))).statusCode).toBe(200);
      });
    });

    it('is read-only: no write method exists for the organization', async () => {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'] as const) {
        const response = await a.browser.request({ method, url: URL, payload: { seats: 999 } });
        expect(response.statusCode, method).toBe(404);
      }
    });
  },
);

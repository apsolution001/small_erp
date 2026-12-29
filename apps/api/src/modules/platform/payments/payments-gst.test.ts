/**
 * GST on subscription payments typed by the team (owner 2026-12-29: 18% on top, always), on the
 * test database: quote and record for the same state, another state and an unknown state; the split
 * of the money received adds up; no seller settings = refused; the parties are copied onto the
 * payment; payments from before GST keep their plain receipt. Every expected amount is worked out
 * by hand.
 */
import {
  apiErrorBodySchema,
  indiaToday,
  platformPaymentListResponseSchema,
  platformPaymentQuoteSchema,
  subscriptionPaymentSchema,
  type SubscriptionPayment,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../../../core/auth/test-support.js';
import type { PdfRenderer } from '../../../core/pdf/pdf-renderer.js';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  companies,
  companyBillingDetails,
  companySubscriptions,
  platformBillingSettings,
  subscriptionPayments,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { saveTestBillingSettings, TEST_SELLER } from '../billing-settings/test-support.js';

const FAKE_PDF = Buffer.from('%PDF-1.7 fake');
const REFUSAL = 'Save the GST billing details first (Billing settings).';

const pages: string[] = [];
const renderer: PdfRenderer = {
  render(page: string) {
    pages.push(page);
    return Promise.resolve(FAKE_PDF);
  },
  close: () => Promise.resolve(),
};

describe.skipIf(testDatabaseUrl() === null)(
  'GST on team-recorded subscription payments (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    const today = indiaToday(new Date());

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, pdf: renderer },
      });
      await app.ready();
      team = await signInPlatformUser(app);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      pages.length = 0;
      await saveTestBillingSettings(tdb.db, team.id);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const paymentsUrl = (orgId: string) => `/api/platform/organizations/${orgId}/payments`;

    async function organization(name: string, stateCode: string | null = null): Promise<string> {
      const { session } = await signUpCompany(new Browser(app), { companyName: name });
      await tdb.db.update(companies).set({ stateCode }).where(eq(companies.id, session.company.id));
      return session.company.id;
    }

    async function quote(orgId: string, seats: number, months = 1) {
      const response = await team.browser.get(
        `${paymentsUrl(orgId)}/quote?kind=SUBSCRIPTION&seats=${String(seats)}&months=${String(months)}`,
      );
      expect(response.statusCode, response.body).toBe(200);
      return platformPaymentQuoteSchema.parse(response.json());
    }

    function pay(orgId: string, amount: string, seats = 1): Promise<LightMyRequestResponse> {
      return team.browser.post(paymentsUrl(orgId), {
        kind: 'SUBSCRIPTION',
        seats,
        amount,
        receivedOn: today,
        mode: 'UPI',
      });
    }

    async function payOk(orgId: string, amount: string, seats = 1): Promise<SubscriptionPayment> {
      const response = await pay(orgId, amount, seats);
      expect(response.statusCode, response.body).toBe(201);
      return subscriptionPaymentSchema.parse(response.json());
    }

    async function storedRow(paymentId: string) {
      const [row] = await tdb.db
        .select()
        .from(subscriptionPayments)
        .where(eq(subscriptionPayments.id, paymentId));
      if (!row) throw new Error('payment not stored');
      return row;
    }

    async function receipt(paymentId: string): Promise<string> {
      const response = await team.browser.get(`/api/platform/payments/${paymentId}/receipt.pdf`);
      expect(response.statusCode, response.body).toBe(200);
      return pages.at(-1) ?? '';
    }

    describe('positive cases', () => {
      it('same state: the quote adds 18% and the payment splits it into CGST and SGST', async () => {
        const org = await organization('Same State Co', '24');
        expect(await quote(org, 3)).toMatchObject({
          amount: '413.00',
          taxableAmount: '350.00',
          gstAmount: '63.00',
        });
        const saved = await payOk(org, '413.00', 3);
        expect(saved).toMatchObject({ taxableAmount: '350.00', gstAmount: '63.00' });
        expect(await storedRow(saved.id)).toMatchObject({
          gstRate: '18.00',
          taxableAmount: '350.00',
          cgstAmount: '31.50',
          sgstAmount: '31.50',
          igstAmount: '0.00',
        });
      });

      it('another state: the whole 18% is IGST and the invoice says so', async () => {
        const org = await organization('Other State Co', '27');
        expect(await quote(org, 1)).toMatchObject({ amount: '236.00', gstAmount: '36.00' });
        const saved = await payOk(org, '236.00');
        expect(await storedRow(saved.id)).toMatchObject({
          taxableAmount: '200.00',
          cgstAmount: '0.00',
          sgstAmount: '0.00',
          igstAmount: '36.00',
        });
        const page = await receipt(saved.id);
        expect(page).toContain('Tax invoice');
        expect(page).toContain('IGST @ 18%');
        expect(page).not.toContain('CGST');
        expect(page).toContain('Maharashtra (27)');
      });

      it('the yearly quote is 12 months of the price plus 18%', async () => {
        const org = await organization('Yearly GST Co', '24');
        // 5 users: 400 x 12 = 4800.00; 18% = 864.00.
        expect(await quote(org, 5, 12)).toMatchObject({
          amount: '5664.00',
          taxableAmount: '4800.00',
          gstAmount: '864.00',
        });
      });

      it('billing details saved by the organization decide the state and the name on the invoice', async () => {
        const org = await organization('Settings Name Co', '24');
        await tdb.db.insert(companyBillingDetails).values({
          companyId: org,
          name: 'Billing Legal Name LLP',
          email: 'accounts@example.com',
          gstin: '27ABCDE1234F1Z5',
          address: '7 Billing Street',
          city: 'Pune',
          stateCode: '27',
          pincode: '411001',
        });
        const saved = await payOk(org, '236.00');
        expect(await storedRow(saved.id)).toMatchObject({ igstAmount: '36.00' });
        const page = await receipt(saved.id);
        expect(page).toContain('Billing Legal Name LLP');
        expect(page).toContain('27ABCDE1234F1Z5');
        expect(page).not.toContain('Settings Name Co');
      });
    });

    describe('negative cases', () => {
      it('without the seller GST details the quote and the payment are refused and nothing is written', async () => {
        const org = await organization('No Seller Co', '24');
        await tdb.db.delete(platformBillingSettings);
        const quoted = await team.browser.get(
          `${paymentsUrl(org)}/quote?kind=SUBSCRIPTION&seats=1&months=1`,
        );
        const paid = await pay(org, '236.00');
        for (const response of [quoted, paid]) {
          expect(response.statusCode, response.body).toBe(503);
          expect(apiErrorBodySchema.parse(response.json()).error).toMatchObject({
            code: 'payments_not_configured',
            message: REFUSAL,
          });
        }
        const rows = await tdb.db
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.companyId, org));
        expect(rows).toEqual([]);
        const [facts] = await tdb.db
          .select()
          .from(companySubscriptions)
          .where(eq(companySubscriptions.companyId, org));
        expect(facts).toMatchObject({ paidUntil: null, seats: 1 });
      });
    });

    describe('edge cases', () => {
      it('an unknown customer state is taxed as the seller state', async () => {
        const org = await organization('No State Co');
        const saved = await payOk(org, '236.00');
        expect(await storedRow(saved.id)).toMatchObject({
          cgstAmount: '18.00',
          sgstAmount: '18.00',
          igstAmount: '0.00',
        });
        expect(await receipt(saved.id)).toContain('Gujarat (24)');
      });

      it.each([
        // amount received, taxable, CGST, SGST — by hand: taxable = amount / 1.18, half-up.
        ['200.00', '169.49', '15.26', '15.25'],
        ['100.01', '84.75', '7.63', '7.63'],
        ['1.00', '0.85', '0.08', '0.07'],
        ['0.01', '0.01', '0.00', '0.00'],
      ])('%s received: the parts add up to the paisa', async (amount, taxable, cgst, sgst) => {
        const org = await organization(`Odd Paisa ${amount}`, '24');
        const saved = await payOk(org, amount);
        expect(await storedRow(saved.id)).toMatchObject({
          amount,
          taxableAmount: taxable,
          cgstAmount: cgst,
          sgstAmount: sgst,
          igstAmount: '0.00',
        });
      });

      it('a later change of seller or customer details never changes an issued invoice', async () => {
        const org = await organization('Snapshot Co', '24');
        const saved = await payOk(org, '236.00');
        const before = await receipt(saved.id);
        await saveTestBillingSettings(tdb.db, team.id, {
          legalName: 'Renamed Seller',
          stateCode: '29',
        });
        await tdb.db
          .update(companies)
          .set({ name: 'Renamed Customer', stateCode: '29' })
          .where(eq(companies.id, org));
        const after = await receipt(saved.id);
        expect(after).toBe(before);
        expect(after).toContain(TEST_SELLER.legalName);
        expect(after).toContain('Snapshot Co');
        expect((await storedRow(saved.id)).invoiceParties?.seller.stateCode).toBe('24');
      });

      it('a payment from before GST has no split and still prints the old receipt', async () => {
        const org = await organization('Old Payment Co', '24');
        const [old] = await tdb.db
          .insert(subscriptionPayments)
          .values({
            companyId: org,
            number: 'SUB-0126-9001',
            kind: 'SUBSCRIPTION',
            seats: 1,
            periodFrom: '2026-01-05',
            periodTo: '2026-02-04',
            amount: '200.00',
            receivedOn: '2026-01-05',
            mode: 'CASH',
            createdBy: team.id,
          })
          .returning();
        const list = platformPaymentListResponseSchema.parse(
          (await team.browser.get(paymentsUrl(org))).json(),
        );
        expect(list.items[0]).toMatchObject({ taxableAmount: null, gstAmount: null });
        const page = await receipt(old?.id ?? '');
        expect(page).toContain('Subscription receipt');
        expect(page).not.toContain('Tax invoice');
        expect(page).not.toContain('GST @');
      });
    });
  },
);

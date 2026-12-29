/**
 * A queued row turned into the email to send, from the facts as they are when it is sent: trial
 * reminders that are still true, the GST invoice with its PDF, and nothing for what is no longer
 * true or belongs to another company.
 */
import { addDaysIso, indiaToday, subscriptionPaymentSchema } from '@erp/shared';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, signUpCompany } from '../core/auth/test-support.js';
import type { PdfRenderer } from '../core/pdf/pdf-renderer.js';
import { signInPlatformUser } from '../core/platform/test-support.js';
import { buildTestApp } from '../core/testing.js';
import { companySubscriptions, gatewayEvents, type BillingEmailRow } from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import { saveTestBillingSettings } from '../modules/platform/billing-settings/test-support.js';
import { billingEmailMessage, type JobContext } from './billing-email-message.js';

const FAKE_PDF = Buffer.from('%PDF-1.7 fake');
const renderer: PdfRenderer = {
  render: () => Promise.resolve(FAKE_PDF),
  close: () => Promise.resolve(),
};

describe.skipIf(testDatabaseUrl() === null)(
  'billing email message (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let context: JobContext;
    let companyId: string;
    let otherId: string;
    let paymentId: string;
    let paymentNumber: string;
    let cancelledId: string;
    const today = indiaToday(new Date());

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle, pdf: renderer },
      });
      await app.ready();
      context = { app, appUrl: 'https://app.example.com' };
      const team = await signInPlatformUser(app);
      await saveTestBillingSettings(tdb.db, team.id);
      const create = async (name: string) =>
        (await signUpCompany(new Browser(app), { companyName: name })).session.company.id;
      companyId = await create('Invoice Co');
      otherId = await create('Other Co');
      const url = `/api/platform/organizations/${companyId}/payments`;
      const pay = async () => {
        const response = await team.browser.post(url, {
          kind: 'SUBSCRIPTION',
          seats: 1,
          amount: '236.00',
          receivedOn: today,
          mode: 'UPI',
        });
        expect(response.statusCode, response.body).toBe(201);
        return subscriptionPaymentSchema.parse(response.json());
      };
      const kept = await pay();
      paymentId = kept.id;
      paymentNumber = kept.number;
      cancelledId = (await pay()).id;
      const cancelled = await team.browser.post(`${url}/${cancelledId}/cancel`, {
        reason: 'twice',
      });
      expect(cancelled.statusCode, cancelled.body).toBe(200);
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      // Back to an unpaid trial; reminder tests set their own end date.
      await tdb.db
        .update(companySubscriptions)
        .set({ trialEndsOn: addDaysIso(today, 7), paidUntil: null, billingAnchorDay: null })
        .where(eq(companySubscriptions.companyId, companyId));
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    function row(
      kind: BillingEmailRow['kind'],
      reference: string,
      company = companyId,
    ): BillingEmailRow {
      const at = new Date();
      return {
        id: randomUUID(),
        companyId: company,
        kind,
        reference,
        toEmail: 'admin@example.com',
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: at,
        lastError: null,
        sentAt: null,
        createdAt: at,
        updatedAt: at,
      };
    }

    const message = (queued: BillingEmailRow) => billingEmailMessage(context, queued, new Date());

    describe('positive cases', () => {
      it('a trial reminder counts the days left today, today included', async () => {
        const result = await message(row('TRIAL_DAY_7', addDaysIso(today, 7)));
        expect(result?.to).toEqual([{ address: 'admin@example.com' }]);
        expect(result?.subject).toBe('8 days left in your Small ERP free trial');
        expect(result?.text).toContain('Invoice Co');
      });

      it('the GST invoice email carries the PDF', async () => {
        const result = await message(row('GST_INVOICE', paymentId));
        expect(result?.attachments).toEqual([
          {
            fileName: `${paymentNumber}.pdf`,
            contentType: 'application/pdf',
            content: FAKE_PDF,
          },
        ]);
      });

      it('a failed payment says Razorpay tries again; a halted one says it has stopped', async () => {
        await tdb.db.insert(gatewayEvents).values([
          { eventId: 'evt_pending', type: 'subscription.pending', payload: {} },
          { eventId: 'evt_halted', type: 'subscription.halted', payload: {} },
        ]);
        const pending = await message(row('PAYMENT_FAILED', 'evt_pending'));
        expect(pending?.text).toContain('Invoice Co');
        expect(pending?.text).toContain('Razorpay will try again');
        const halted = await message(row('PAYMENT_FAILED', 'evt_halted'));
        expect(halted?.text).toContain('Invoice Co');
        expect(halted?.subject).toBe('Your Small ERP automatic payment has stopped');
      });
    });

    describe('negative cases', () => {
      it('no invoice for a cancelled payment', async () => {
        expect(await message(row('GST_INVOICE', cancelledId))).toBeNull();
      });

      it("no invoice of one company under another company's row", async () => {
        expect(await message(row('GST_INVOICE', paymentId, otherId))).toBeNull();
      });

      it('no reminder once the organization has paid', async () => {
        await tdb.db
          .update(companySubscriptions)
          .set({ paidUntil: addDaysIso(today, 30), billingAnchorDay: 1 })
          .where(eq(companySubscriptions.companyId, companyId));
        expect(await message(row('TRIAL_DAY_7', addDaysIso(today, 7)))).toBeNull();
      });
    });

    describe('edge cases', () => {
      it('a failed payment whose event is not stored gets the general text', async () => {
        const result = await message(row('PAYMENT_FAILED', 'evt_unknown'));
        expect(result?.subject).toBe('Your Small ERP subscription payment did not go through');
      });

      it('no reminder when a later one is due by now', async () => {
        const ends = addDaysIso(today, 1);
        await tdb.db
          .update(companySubscriptions)
          .set({ trialEndsOn: ends })
          .where(eq(companySubscriptions.companyId, companyId));
        expect(await message(row('TRIAL_DAY_7', ends))).toBeNull();
        expect(await message(row('TRIAL_DAY_13', ends))).not.toBeNull();
      });

      it('no reminder for an end date the trial no longer has (it was extended)', async () => {
        await tdb.db
          .update(companySubscriptions)
          .set({ trialEndsOn: addDaysIso(today, 20) })
          .where(eq(companySubscriptions.companyId, companyId));
        expect(await message(row('TRIAL_DAY_7', addDaysIso(today, 7)))).toBeNull();
      });
    });
  },
);

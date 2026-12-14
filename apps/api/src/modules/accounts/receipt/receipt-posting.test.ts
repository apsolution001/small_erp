/**
 * Receipt posting under concurrency (real database): receipts settling the same invoice (or the
 * same opening balance) posted at the same moment never over-settle it; an invoice cancel racing
 * a receipt never leaves a cancelled invoice settled; the database check is the last line of
 * defence; cancel restores the amounts exactly.
 */
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { salesInvoices } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { buildTestApp } from '../../../core/testing.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import {
  addAccountsCustomer,
  createReceipt,
  invoicePaidOf,
  receiptBody,
  RECEIPTS,
  seedInvoice,
  setUpReceivablesCompany,
  type ReceivablesCompany,
} from '../receivables-test-support.js';

function together<T>(requests: readonly (() => Promise<T>)[]): Promise<T[]> {
  return Promise.all(requests.map((request) => request()));
}

describe.skipIf(testDatabaseUrl() === null)(
  'receipt posting races (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: ReceivablesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      co = await setUpReceivablesCompany(app, tdb.db, 'Receipt Races Co');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    it('five receipts racing for the full balance of one invoice: exactly one posts', async () => {
      const invoice = await seedInvoice(tdb.db, co, {
        customerId: co.customerA,
        documentDate: '2026-11-01',
      });
      const drafts = [];
      for (let i = 0; i < 5; i += 1) {
        drafts.push(
          await createReceipt(
            co.admin,
            receiptBody(co.customerA, {
              amount: '1180',
              allocations: [{ salesInvoiceId: invoice.id, amount: '1180' }],
            }),
          ),
        );
      }
      const answers = await together(
        drafts.map((draft) => () => co.admin.browser.post(`${RECEIPTS}/${draft.id}/post`)),
      );
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 400, 400, 400, 400]);
      expect(await invoicePaidOf(tdb.db, co.companyId, invoice.id)).toBe('1180.00');
    });

    it('receipts racing for the same opening balance never settle more than it', async () => {
      const customer = await addAccountsCustomer(co.admin, 'CUS-RACE', {
        openingBalance: '1000',
        openingBalanceDate: '2026-04-01',
      });
      const drafts = [];
      for (let i = 0; i < 4; i += 1) {
        drafts.push(
          await createReceipt(
            co.admin,
            receiptBody(customer, {
              amount: '600',
              allocations: [{ targetType: 'OPENING', amount: '600' }],
            }),
          ),
        );
      }
      const answers = await together(
        drafts.map((draft) => () => co.admin.browser.post(`${RECEIPTS}/${draft.id}/post`)),
      );
      expect(answers.filter((answer) => answer.statusCode === 200)).toHaveLength(1);
    });

    it('an invoice cancel racing a receipt post: a cancelled invoice never ends up settled', async () => {
      for (let round = 0; round < 4; round += 1) {
        const invoice = await seedInvoice(tdb.db, co, {
          customerId: co.customerA,
          documentDate: '2026-11-01',
        });
        const draft = await createReceipt(
          co.admin,
          receiptBody(co.customerA, {
            amount: '100',
            allocations: [{ salesInvoiceId: invoice.id, amount: '100' }],
          }),
        );
        // The draft blocks the cancel; only the post can win.
        const [post, cancel] = await together([
          () => co.admin.browser.post(`${RECEIPTS}/${draft.id}/post`),
          () => co.admin.browser.post(`/api/sales/invoices/${invoice.id}/cancel`),
        ]);
        expect(post?.statusCode).toBe(200);
        expect(cancel?.statusCode).toBe(409);
        const [state] = await withTenant(tdb.db, co.companyId, (t) =>
          t.tx
            .select({ status: salesInvoices.status, paid: salesInvoices.paidAmount })
            .from(salesInvoices)
            .where(eq(salesInvoices.id, invoice.id)),
        );
        expect(state?.status === 'CANCELLED' && state.paid !== '0.00').toBe(false);
      }
    });

    it('the database refuses a paid amount above the invoice total (last line of defence)', async () => {
      const invoice = await seedInvoice(tdb.db, co, {
        customerId: co.customerA,
        documentDate: '2026-11-01',
      });
      await expect(
        withTenant(tdb.db, co.companyId, (t) =>
          t.tx
            .update(salesInvoices)
            .set({ paidAmount: sql`${salesInvoices.grandTotal} + 0.01` })
            .where(eq(salesInvoices.id, invoice.id)),
        ),
      ).rejects.toThrow();
      expect(await invoicePaidOf(tdb.db, co.companyId, invoice.id)).toBe('0.00');
    });

    it('cancelling receipts racing each other restores the invoice exactly', async () => {
      const invoice = await seedInvoice(tdb.db, co, {
        customerId: co.customerA,
        documentDate: '2026-11-01',
      });
      const ids: string[] = [];
      for (const amount of ['100', '200', '300']) {
        const draft = await createReceipt(
          co.admin,
          receiptBody(co.customerA, {
            amount,
            allocations: [{ salesInvoiceId: invoice.id, amount }],
          }),
        );
        expect((await co.admin.browser.post(`${RECEIPTS}/${draft.id}/post`)).statusCode).toBe(200);
        ids.push(draft.id);
      }
      expect(await invoicePaidOf(tdb.db, co.companyId, invoice.id)).toBe('600.00');
      const answers = await together(
        ids.map((id) => () => co.admin.browser.post(`${RECEIPTS}/${id}/cancel`)),
      );
      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200]);
      expect(await invoicePaidOf(tdb.db, co.companyId, invoice.id)).toBe('0.00');
    });
  },
);

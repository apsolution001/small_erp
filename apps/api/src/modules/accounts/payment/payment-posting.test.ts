/**
 * Payment posting under concurrency (real database): two payments settling the same bill (or the
 * same opening balance) posted at the same moment never over-settle it; a bill cancel racing a
 * payment post never leaves a cancelled bill settled; the database check is the last line of
 * defence; cancel restores the amounts exactly.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payments, purchaseBills } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { buildTestApp } from '../../../core/testing.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { signInWithRole } from '../../settings/users/test-support.js';
import {
  addAccountsSupplier,
  createPayment,
  paidOf,
  paymentBody,
  PAYMENTS,
  seedBill,
  setUpAccountsCompany,
  type AccountsCompany,
} from '../test-support.js';

/** Runs every request at once; answers in the same order. */
function together<T>(requests: readonly (() => Promise<T>)[]): Promise<T[]> {
  return Promise.all(requests.map((request) => request()));
}

describe.skipIf(testDatabaseUrl() === null)(
  'payment posting races (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: AccountsCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      co = await setUpAccountsCompany(app, tdb.db, 'Payment Races Co');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function postedCount(paymentIds: readonly string[]): Promise<number> {
      let posted = 0;
      for (const id of paymentIds) {
        const response = await co.admin.browser.get(`${PAYMENTS}/${id}`);
        if (response.json<{ status: string }>().status === 'POSTED') posted += 1;
      }
      return posted;
    }

    it('five payments racing for the full balance of one bill: exactly one posts', async () => {
      const bill = await seedBill(tdb.db, co, {
        supplierId: co.supplierA,
        documentDate: '2026-11-01',
      });
      const drafts = [];
      for (let i = 0; i < 5; i += 1) {
        drafts.push(
          await createPayment(
            co.admin,
            paymentBody(co.supplierA, {
              amount: '1180',
              allocations: [{ purchaseBillId: bill.id, amount: '1180' }],
            }),
          ),
        );
      }
      const answers = await together(
        drafts.map((draft) => () => co.admin.browser.post(`${PAYMENTS}/${draft.id}/post`)),
      );
      const codes = answers.map((answer) => answer.statusCode).sort();
      expect(codes).toEqual([200, 400, 400, 400, 400]);
      expect(await paidOf(tdb.db, co.companyId, bill.id)).toBe('1180.00');
      expect(await postedCount(drafts.map((draft) => draft.id))).toBe(1);
    });

    it('part payments racing for one bill: what fits posts, the rest is refused, nothing is lost', async () => {
      const bill = await seedBill(tdb.db, co, {
        supplierId: co.supplierA,
        documentDate: '2026-11-01',
      });
      const amounts = ['500', '680', '0.01'];
      const drafts = [];
      for (const amount of amounts) {
        drafts.push(
          await createPayment(
            co.admin,
            paymentBody(co.supplierA, {
              amount,
              allocations: [{ purchaseBillId: bill.id, amount }],
            }),
          ),
        );
      }
      const answers = await together(
        drafts.map((draft) => () => co.admin.browser.post(`${PAYMENTS}/${draft.id}/post`)),
      );
      // Together they are 0.01 above the bill: in any order exactly one is refused, and the bill's
      // paid amount is exactly the sum of the payments that posted (never above its total).
      expect(answers.filter((answer) => answer.statusCode === 400)).toHaveLength(1);
      const postedPaise = answers.reduce(
        (total, answer, index) =>
          answer.statusCode === 200 ? total + Math.round(Number(amounts[index]) * 100) : total,
        0,
      );
      const paid = await paidOf(tdb.db, co.companyId, bill.id);
      expect(Math.round(Number(paid) * 100)).toBe(postedPaise);
      expect(Number(paid)).toBeLessThanOrEqual(1180);
    });

    it('payments racing for the same opening balance never settle more than it', async () => {
      const supplier = await addAccountsSupplier(co.admin, 'SUP-RACE', {
        openingBalance: '1000',
        openingBalanceDate: '2026-04-01',
      });
      const drafts = [];
      for (let i = 0; i < 4; i += 1) {
        drafts.push(
          await createPayment(
            co.admin,
            paymentBody(supplier, {
              amount: '600',
              allocations: [{ targetType: 'OPENING', amount: '600' }],
            }),
          ),
        );
      }
      const answers = await together(
        drafts.map((draft) => () => co.admin.browser.post(`${PAYMENTS}/${draft.id}/post`)),
      );
      expect(answers.filter((answer) => answer.statusCode === 200)).toHaveLength(1);
      expect(await postedCount(drafts.map((draft) => draft.id))).toBe(1);
    });

    it('a bill cancel racing a new payment: a cancelled bill never ends up settled', async () => {
      const manager = await signInWithRole(app, co.admin, 'Manager');
      for (let round = 0; round < 4; round += 1) {
        const bill = await seedBill(tdb.db, co, {
          supplierId: co.supplierA,
          documentDate: '2026-11-01',
        });
        const [created, cancel] = await together([
          () =>
            manager.browser.post(
              PAYMENTS,
              paymentBody(co.supplierA, {
                amount: '100',
                allocations: [{ purchaseBillId: bill.id, amount: '100' }],
              }),
            ),
          () => co.admin.browser.post(`/api/purchase/bills/${bill.id}/cancel`),
        ]);
        // Either order is fine; what matters is the end state after trying to post.
        if (created?.statusCode === 201) {
          const id = created.json<{ id: string }>().id;
          const post = await manager.browser.post(`${PAYMENTS}/${id}/post`);
          if (cancel?.statusCode === 200) {
            // The bill was cancelled before the draft saw it: the post is refused under the lock.
            expect(post.statusCode).toBe(400);
          } else {
            expect(cancel?.statusCode).toBe(409);
            expect(post.statusCode).toBe(200);
          }
        } else {
          expect(cancel?.statusCode).toBe(200);
        }
        const [state] = await withTenant(tdb.db, co.companyId, (t) =>
          t.tx
            .select({ status: purchaseBills.status, paid: purchaseBills.paidAmount })
            .from(purchaseBills)
            .where(eq(purchaseBills.id, bill.id)),
        );
        expect(state?.status === 'CANCELLED' && state.paid !== '0.00').toBe(false);
      }
    });

    it('the database refuses a paid amount above the bill total (last line of defence)', async () => {
      const bill = await seedBill(tdb.db, co, {
        supplierId: co.supplierA,
        documentDate: '2026-11-01',
      });
      await expect(
        withTenant(tdb.db, co.companyId, (t) =>
          t.tx
            .update(purchaseBills)
            .set({ paidAmount: sql`${purchaseBills.grandTotal} + 0.01` })
            .where(eq(purchaseBills.id, bill.id)),
        ),
      ).rejects.toThrow();
      expect(await paidOf(tdb.db, co.companyId, bill.id)).toBe('0.00');
    });

    it('cancelling payments racing each other restores the bill exactly', async () => {
      const bill = await seedBill(tdb.db, co, {
        supplierId: co.supplierA,
        documentDate: '2026-11-01',
      });
      const ids: string[] = [];
      for (const amount of ['100', '200', '300']) {
        const draft = await createPayment(
          co.admin,
          paymentBody(co.supplierA, { amount, allocations: [{ purchaseBillId: bill.id, amount }] }),
        );
        expect((await co.admin.browser.post(`${PAYMENTS}/${draft.id}/post`)).statusCode).toBe(200);
        ids.push(draft.id);
      }
      expect(await paidOf(tdb.db, co.companyId, bill.id)).toBe('600.00');
      const answers = await together(
        ids.map((id) => () => co.admin.browser.post(`${PAYMENTS}/${id}/cancel`)),
      );
      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200]);
      expect(await paidOf(tdb.db, co.companyId, bill.id)).toBe('0.00');
      const live = await withTenant(tdb.db, co.companyId, (t) =>
        t.tx
          .select({ id: payments.id })
          .from(payments)
          .where(and(eq(payments.supplierId, co.supplierA), eq(payments.status, 'POSTED'))),
      );
      expect(live.filter((row) => ids.includes(row.id))).toEqual([]);
    });
  },
);

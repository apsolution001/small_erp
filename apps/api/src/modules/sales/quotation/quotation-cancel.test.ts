/**
 * Cancelling a quotation (owner, 2026-12-23): refused while a sales order made from it is a draft
 * or confirmed, naming the way out; allowed again once that order is deleted, cancelled or moved to
 * another quotation. A refusal writes nothing.
 */
import type { Quotation } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, salesOrders } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  errorOf,
  setSalesPosting,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import {
  actOnOrder,
  createOrder,
  deleteOrder,
  editOrder,
  fromQuotation,
  tryCreateOrder,
} from '../sales-order/test-support.js';
import { actOnQuotation, createQuotation, QUOTATIONS_URL, readQuotation } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'cancelling a quotation with a sales order (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
      a = await setUpSalesCompany(app, tdb.db, 'Quotation Cancel A');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const sentQuotation = async (): Promise<Quotation> =>
      actOnQuotation(a, (await createQuotation(a)).id, 'post');

    const tryCancel = (id: string) => a.admin.browser.post(`${QUOTATIONS_URL}/${id}/cancel`);

    async function expectRefused(quotation: Quotation, has: string): Promise<void> {
      const before = await readQuotation(a, quotation.id);
      const response = await tryCancel(quotation.id);
      expect(response.statusCode, response.body).toBe(409);
      expect(errorOf(response)).toMatchObject({
        code: 'not_allowed',
        message: `Quotation ${quotation.number ?? ''} can't be cancelled because it has ${has}`,
      });
      expect(await readQuotation(a, quotation.id)).toEqual(before);
      const audits = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.entityId, quotation.id), eq(auditLog.action, 'sales.quotation.cancel')),
        );
      expect(audits).toEqual([]);
    }

    async function expectCancels(quotation: Quotation): Promise<void> {
      const cancelled = await actOnQuotation(a, quotation.id, 'cancel');
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: quotation.number });
    }

    const HAS_DRAFT = 'a draft sales order. Delete that draft first.';

    it('refused with a draft order, allowed once the draft is deleted', async () => {
      const quotation = await sentQuotation();
      const draft = await createOrder(a, fromQuotation(quotation));
      await expectRefused(quotation, HAS_DRAFT);
      await deleteOrder(a, draft.id);
      await expectCancels(quotation);
    });

    it('refused with a confirmed order, allowed once that order is cancelled', async () => {
      const quotation = await sentQuotation();
      const draft = await createOrder(a, fromQuotation(quotation));
      const order = await actOnOrder(a, draft.id, 'post');
      await expectRefused(quotation, `sales order ${order.number ?? ''}. Cancel that order first.`);
      await actOnOrder(a, order.id, 'cancel');
      await expectCancels(quotation);
    });

    it('a cancelled order beside a new draft: the draft still blocks it', async () => {
      const quotation = await sentQuotation();
      const first = await createOrder(a, fromQuotation(quotation));
      await actOnOrder(a, first.id, 'post');
      await actOnOrder(a, first.id, 'cancel');
      const second = await createOrder(a, fromQuotation(quotation));
      await expectRefused(quotation, HAS_DRAFT);
      await deleteOrder(a, second.id);
      await expectCancels(quotation);
    });

    it('allowed once the order uses another quotation', async () => {
      const quotation = await sentQuotation();
      const other = await sentQuotation();
      const order = await createOrder(a, fromQuotation(quotation));
      await editOrder(a, order.id, fromQuotation(other));
      await expectCancels(quotation);
      await expectRefused(other, HAS_DRAFT);
    });

    it('the same rule when neither document needs posting', async () => {
      await setSalesPosting(a, {
        quotationPostingRequired: false,
        salesOrderPostingRequired: false,
      });
      try {
        const quotation = await createQuotation(a);
        const order = await createOrder(a, fromQuotation(quotation));
        expect(order.status).toBe('CONFIRMED');
        await expectRefused(
          quotation,
          `sales order ${order.number ?? ''}. Cancel that order first.`,
        );
        await actOnOrder(a, order.id, 'cancel');
        await expectCancels(quotation);
      } finally {
        await setSalesPosting(a);
      }
    });

    it('cancelled and ordered at the same moment: never a cancelled quotation with an order', async () => {
      const quotation = await sentQuotation();
      const [cancel, order] = await Promise.all([
        tryCancel(quotation.id),
        tryCreateOrder(a, fromQuotation(quotation)),
      ]);
      expect([
        [200, 400],
        [409, 201],
      ]).toContainEqual([cancel.statusCode, order.statusCode]);
      const orders = await tdb.db
        .select()
        .from(salesOrders)
        .where(eq(salesOrders.quotationId, quotation.id));
      const { status } = await readQuotation(a, quotation.id);
      expect([status, orders.length]).toEqual(
        cancel.statusCode === 200 ? ['CANCELLED', 0] : ['SENT', 1],
      );
    });
  },
);

/**
 * One quotation, one sales order (owner 2026-12-23): a quotation whose sales order is not cancelled
 * (a draft counts) can't be used for another one, on create or on edit, also when two users save
 * at the same moment; cancelling or deleting the order frees it; duplicates saved before the rule
 * can still be edited and posted. The quotation names its order (`salesOrder`), and the order
 * form's dropdown (`availableForOrder=true`) lists only the free, sent quotations of the company.
 */
import { quotationListResponseSchema, type Quotation, type QuotationInput } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { salesOrders } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { insertConfirmedSalesOrder } from '../delivery-challan/test-support.js';
import {
  actOnQuotation,
  createQuotation,
  QUOTATIONS_URL,
  readQuotation,
} from '../quotation/test-support.js';
import {
  fieldsOf,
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
  patchOrder,
  readOrder,
  tryCreateOrder,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'one quotation, one sales order (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let b: SalesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
      a = await setUpSalesCompany(app, tdb.db, 'One Order A');
      b = await setUpSalesCompany(app, tdb.db, 'One Order B');
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function sentQuotation(
      co: SalesCompany,
      overrides: Partial<QuotationInput> = {},
    ): Promise<Quotation> {
      return actOnQuotation(co, (await createQuotation(co, overrides)).id, 'post');
    }

    const ordersOf = (quotationId: string) =>
      tdb.db.select().from(salesOrders).where(eq(salesOrders.quotationId, quotationId));

    /** The save was refused with exactly this field error, for a draft or a numbered order. */
    function expectAlreadyOrdered(
      response: LightMyRequestResponse,
      quotation: Quotation,
      orderNumber: string | null,
    ): void {
      expect(response.statusCode, response.body).toBe(400);
      const has =
        orderNumber === null
          ? 'a draft sales order. Delete that draft'
          : `sales order ${orderNumber}. Cancel that order`;
      expect(fieldsOf(response)).toEqual([
        {
          path: 'quotationId',
          code: 'quotation_already_ordered',
          message: `Quotation ${quotation.number ?? ''} already has ${has} first, or choose another quotation.`,
        },
      ]);
    }

    describe('a quotation that already has an order', () => {
      it('is refused for a new order: a draft counts, then the confirmed one by its number', async () => {
        const quotation = await sentQuotation(a);
        const order = await createOrder(a, fromQuotation(quotation));
        expectAlreadyOrdered(await tryCreateOrder(a, fromQuotation(quotation)), quotation, null);

        const { number } = await actOnOrder(a, order.id, 'post');
        expect(number).not.toBeNull();
        expectAlreadyOrdered(await tryCreateOrder(a, fromQuotation(quotation)), quotation, number);
        // Also without linking any line.
        expectAlreadyOrdered(
          await tryCreateOrder(a, { quotationId: quotation.id }),
          quotation,
          number,
        );
        expect(await ordersOf(quotation.id)).toHaveLength(1);
      });

      it('is refused when an order switches to it; the order keeps what it had', async () => {
        const taken = await sentQuotation(a);
        const owner = await createOrder(a, fromQuotation(taken));
        const other = await sentQuotation(a);
        const plain = await createOrder(a);
        const linked = await createOrder(a, fromQuotation(other));

        for (const order of [plain, linked]) {
          expectAlreadyOrdered(await patchOrder(a, order.id, fromQuotation(taken)), taken, null);
          expect(await readOrder(a, order.id)).toEqual(order);
        }
        const { number } = await actOnOrder(a, owner.id, 'post');
        expectAlreadyOrdered(await patchOrder(a, plain.id, fromQuotation(taken)), taken, number);
      });

      it('is free again once the draft is deleted or the order is cancelled', async () => {
        const quotation = await sentQuotation(a);
        const draft = await createOrder(a, fromQuotation(quotation));
        await deleteOrder(a, draft.id);
        const second = await createOrder(a, fromQuotation(quotation));
        await actOnOrder(a, second.id, 'post');
        await actOnOrder(a, second.id, 'cancel');
        const third = await createOrder(a, fromQuotation(quotation));
        expect(third.quotation).toEqual({ id: quotation.id, number: quotation.number });
        // The cancelled one stays on record beside the new one.
        const statuses = (await ordersOf(quotation.id)).map((row) => row.status).sort();
        expect(statuses).toEqual(['CANCELLED', 'DRAFT']);
      });

      it('is free again once its order switches to another quotation, or to none', async () => {
        const quotation = await sentQuotation(a);
        const other = await sentQuotation(a);
        const order = await createOrder(a, fromQuotation(quotation));
        await editOrder(a, order.id, fromQuotation(other));
        const next = await createOrder(a, fromQuotation(quotation));
        // Going back is refused now: the quotation has a new order.
        expectAlreadyOrdered(
          await patchOrder(a, order.id, fromQuotation(quotation)),
          quotation,
          null,
        );
        await editOrder(a, next.id);
        expect((await editOrder(a, order.id, fromQuotation(quotation))).quotation?.id).toBe(
          quotation.id,
        );
      });

      it('stays allowed on its own order: a draft, and a confirmed one while editable', async () => {
        const quotation = await sentQuotation(a);
        const own = { ...fromQuotation(quotation), notes: 'Same quotation' };
        const draft = await createOrder(a, fromQuotation(quotation));
        expect(await editOrder(a, draft.id, own)).toMatchObject({
          status: 'DRAFT',
          notes: 'Same quotation',
          quotation: { id: quotation.id },
        });

        await setSalesPosting(a, { salesOrderPostingRequired: false });
        try {
          const confirmed = await editOrder(a, draft.id, own);
          expect(confirmed.status).toBe('CONFIRMED');
          const edited = await editOrder(a, draft.id, { ...own, notes: 'Edited again' });
          expect(edited).toMatchObject({
            number: confirmed.number,
            notes: 'Edited again',
            quotation: { id: quotation.id },
          });
        } finally {
          await setSalesPosting(a);
        }
      });

      it('older duplicates, saved before the rule, can still be edited and posted', async () => {
        const quotation = await sentQuotation(a);
        const first = await createOrder(a, fromQuotation(quotation));
        const duplicate = await insertConfirmedSalesOrder(
          tdb.db,
          a,
          [{ itemId: a.steel.id, qty: '10' }],
          { status: 'DRAFT', number: null },
        );
        await tdb.db
          .update(salesOrders)
          .set({ quotationId: quotation.id })
          .where(eq(salesOrders.id, duplicate.id));

        for (const id of [first.id, duplicate.id]) {
          const edited = await editOrder(a, id, {
            ...fromQuotation(quotation),
            notes: 'Older duplicate',
          });
          expect(edited).toMatchObject({
            notes: 'Older duplicate',
            quotation: { id: quotation.id },
          });
          expect((await actOnOrder(a, id, 'post')).status).toBe('CONFIRMED');
        }
        // A third one is still refused.
        expect((await tryCreateOrder(a, fromQuotation(quotation))).statusCode).toBe(400);
        expect(await ordersOf(quotation.id)).toHaveLength(2);
      });

      it.each([
        { posting: 'required', salesOrderPostingRequired: true },
        { posting: 'not required', salesOrderPostingRequired: false },
      ])(
        'two orders saved at the same moment: exactly one succeeds (posting $posting)',
        async ({ salesOrderPostingRequired }) => {
          const quotation = await sentQuotation(a);
          await setSalesPosting(a, { salesOrderPostingRequired });
          try {
            const responses = await Promise.all([
              tryCreateOrder(a, fromQuotation(quotation)),
              tryCreateOrder(a, fromQuotation(quotation)),
            ]);
            expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 400]);
            const saved = await ordersOf(quotation.id);
            expect(saved).toHaveLength(1);
            const refused = responses.find((response) => response.statusCode === 400);
            if (!refused) throw new Error('No save was refused');
            expectAlreadyOrdered(refused, quotation, saved[0]?.number ?? null);
          } finally {
            await setSalesPosting(a);
          }
        },
      );
    });

    describe('the quotation names its sales order', () => {
      it('none, draft, numbered, none after the cancel, then the new one', async () => {
        const quotation = await sentQuotation(a);
        const orderOf = async () => (await readQuotation(a, quotation.id)).salesOrder;
        expect(quotation.salesOrder).toBeNull();

        const draft = await createOrder(a, fromQuotation(quotation));
        expect(await orderOf()).toEqual({ id: draft.id, number: null });
        const { number } = await actOnOrder(a, draft.id, 'post');
        expect(await orderOf()).toEqual({ id: draft.id, number });
        await actOnOrder(a, draft.id, 'cancel');
        expect(await orderOf()).toBeNull();

        const next = await createOrder(a, fromQuotation(quotation));
        expect(await orderOf()).toEqual({ id: next.id, number: null });
        await deleteOrder(a, next.id);
        expect(await orderOf()).toBeNull();
      });
    });

    describe('GET /api/sales/quotations?availableForOrder=true', () => {
      async function available(co: SalesCompany, query = '') {
        const url = `${QUOTATIONS_URL}?availableForOrder=true${query}`;
        const response = await co.admin.browser.get(url);
        expect(response.statusCode, response.body).toBe(200);
        const page = quotationListResponseSchema.parse(response.json());
        return { total: page.total, ids: page.items.map((row) => row.id).sort() };
      }

      const answer = (...rows: Quotation[]) => ({
        total: rows.length,
        ids: rows.map((row) => row.id).sort(),
      });

      it('lists sent quotations without an order; rows and total agree with every filter', async () => {
        const co = await setUpSalesCompany(app, tdb.db, 'Available List Co');
        const free = await sentQuotation(co);
        const freeGj = await sentQuotation(co, { customerId: co.customerGj.id });
        const cancelledOrder = await sentQuotation(co);
        const reordered = await createOrder(co, fromQuotation(cancelledOrder));
        await actOnOrder(co, reordered.id, 'post');
        await actOnOrder(co, reordered.id, 'cancel');

        // None of these is free: a draft, a cancelled one, with a draft and with a confirmed order.
        await createQuotation(co);
        await actOnQuotation(co, (await sentQuotation(co)).id, 'cancel');
        await createOrder(co, fromQuotation(await sentQuotation(co)));
        const ordered = await sentQuotation(co, { customerId: co.customerGj.id });
        await actOnOrder(co, (await createOrder(co, fromQuotation(ordered))).id, 'post');

        expect(await available(co)).toEqual(answer(free, freeGj, cancelledOrder));
        expect(await available(co, `&customerId=${co.customerMh.id}`)).toEqual(
          answer(free, cancelledOrder),
        );
        expect(await available(co, '&q=surat')).toEqual(answer(freeGj));
        expect(await available(co, `&q=${free.number ?? ''}`)).toEqual(answer(free));
        expect(await available(co, `&q=${ordered.number ?? ''}`)).toEqual(answer());
        expect(await available(co, `&q=surat&customerId=${co.customerMh.id}`)).toEqual(answer());
        expect(await available(co, '&status=DRAFT')).toEqual(answer());

        // Page by page: the total counts every page, and no row is lost or repeated.
        const pages: string[] = [];
        for (const page of [1, 2, 3]) {
          const one = await available(co, `&pageSize=1&page=${page}`);
          expect(one.total).toBe(3);
          pages.push(...one.ids);
        }
        expect(pages.sort()).toEqual(answer(free, freeGj, cancelledOrder).ids);

        // The export follows the same filter: the title row and the three free ones.
        const exported = await co.admin.browser.get(
          `${QUOTATIONS_URL}/export?availableForOrder=true`,
        );
        expect(exported.statusCode).toBe(200);
        expect(await readXlsxRows(exported.rawPayload)).toHaveLength(4);
      });

      it('refuses any other value', async () => {
        for (const value of ['false', '1']) {
          const url = `${QUOTATIONS_URL}?availableForOrder=${value}`;
          expect((await a.admin.browser.get(url)).statusCode, value).toBe(400);
        }
      });

      it("never shows another company's quotations, and its orders change nothing", async () => {
        const co = await setUpSalesCompany(app, tdb.db, 'Available Own Co');
        const own = await sentQuotation(co);
        const foreign = await sentQuotation(b);
        expect(await available(co)).toEqual(answer(own));
        expect((await available(b)).ids).toContain(foreign.id);
        expect((await available(b)).ids).not.toContain(own.id);
        expect(await available(co, `&customerId=${b.customerMh.id}`)).toEqual(answer());

        // B can't take this quotation, so it stays free for its own company.
        const attempt = await tryCreateOrder(b, { quotationId: own.id });
        expect(attempt.statusCode).toBe(400);
        expect(fieldsOf(attempt)).toEqual([
          expect.objectContaining({ path: 'quotationId', code: 'reference_not_found' }),
        ]);
        expect(attempt.body).not.toContain(own.number);
        await createOrder(b, fromQuotation(foreign));
        expect((await available(b)).ids).not.toContain(foreign.id);
        expect(await available(co)).toEqual(answer(own));
      });
    });
  },
);

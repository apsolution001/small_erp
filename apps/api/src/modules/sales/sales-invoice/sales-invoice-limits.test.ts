/**
 * Sales invoice limits: challan links (same customer, posted, not cancelled, of this company), the
 * challan-line checks (on the invoice's challans, same item), the billable-qty limit (on save, at
 * post under a lock, two posts at the same time, returned goods reduce it, cancelled invoices free
 * it), the sales order rules (and its challans' orders) and the unit's decimals. Invoices after real
 * sales returns: `sales-invoice-after-return.test.ts`.
 */
import { salesInvoiceSchema, type SalesInvoice, type SalesInvoiceInput } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { deliveryChallans } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  expectStatus,
  fieldsOf,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import {
  cancelChallan,
  seedChallan,
  seedSalesOrder,
  setReturnedQty,
  type SeededDocument,
} from './test-support.js';

const BASE = '/api/sales/invoices';

describe.skipIf(testDatabaseUrl() === null)(
  'sales invoice limits (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: SalesCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpSalesCompany(app, tdb.db, 'Invoice Limits Co');
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '100000');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '100000');
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A posted challan of `qty` steel to `customerId`. */
    const steelChallan = (qty: string, customerId = co.customerMh.id) =>
      seedChallan(tdb.db, co, { customerId, lines: [{ itemId: co.steel.id, qty }] });

    /** An invoice of `qty` steel against the first line of `dc`. */
    function invoiceOf(
      dc: SeededDocument,
      qty: string,
      overrides: Partial<SalesInvoiceInput> = {},
    ): SalesInvoiceInput {
      return {
        customerId: co.customerMh.id,
        deliveryChallanIds: [dc.id],
        documentDate: '2026-12-06',
        lines: [
          {
            itemId: co.steel.id,
            qty,
            rate: '100',
            gstRate: 18,
            deliveryChallanLineId: dc.lineIds[0] ?? '',
          },
        ],
        ...overrides,
      };
    }

    async function create(input: SalesInvoiceInput): Promise<SalesInvoice> {
      const response = await co.admin.browser.post(BASE, input);
      expectStatus(response, 201);
      return salesInvoiceSchema.parse(response.json());
    }

    const postInvoice = (id: string) => co.admin.browser.post(`${BASE}/${id}/post`);
    const cancelInvoice = (id: string) => co.admin.browser.post(`${BASE}/${id}/cancel`);

    describe('challan links', () => {
      it('the same challan listed twice counts once', async () => {
        const dc = await steelChallan('10');
        const invoice = await create(invoiceOf(dc, '4', { deliveryChallanIds: [dc.id, dc.id] }));
        expect(invoice.deliveryChallans).toEqual([{ id: dc.id, number: dc.number }]);
      });

      it('refuses a challan of another customer, a draft, a cancelled and an unknown one', async () => {
        const other = await steelChallan('5', co.customerGj.id);
        const draft = await seedChallan(tdb.db, co, {
          customerId: co.customerMh.id,
          status: 'DRAFT',
          lines: [{ itemId: co.steel.id, qty: '5' }],
        });
        const cancelled = await steelChallan('5');
        await cancelChallan(tdb.db, co, cancelled.id);
        const unknown = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
        const response = await co.admin.browser.post(
          BASE,
          invoiceOf(other, '1', {
            deliveryChallanIds: [other.id, draft.id, cancelled.id, unknown],
          }),
        );
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
          ['deliveryChallanIds.0', 'customer_mismatch'],
          ['deliveryChallanIds.1', 'not_posted'],
          ['deliveryChallanIds.2', 'reference_cancelled'],
          ['deliveryChallanIds.3', 'reference_not_found'],
        ]);
      });

      it('each line must be a line of the invoice challans, for the same item', async () => {
        const dc = await steelChallan('10');
        const elsewhere = await steelChallan('10');
        const notOnInvoice = await co.admin.browser.post(
          BASE,
          invoiceOf(dc, '1', {
            lines: [
              {
                itemId: co.steel.id,
                qty: '1',
                rate: '1',
                gstRate: 18,
                deliveryChallanLineId: elsewhere.lineIds[0] ?? '',
              },
            ],
          }),
        );
        expect(fieldsOf(notOnInvoice)).toEqual([
          expect.objectContaining({
            path: 'lines.0.deliveryChallanLineId',
            code: 'reference_not_found',
          }),
        ]);
        const wrongItem = await co.admin.browser.post(
          BASE,
          invoiceOf(dc, '1', {
            lines: [
              {
                itemId: co.bolt.id,
                qty: '1',
                rate: '1',
                gstRate: 12,
                deliveryChallanLineId: dc.lineIds[0] ?? '',
              },
            ],
          }),
        );
        expect(fieldsOf(wrongItem)).toEqual([
          expect.objectContaining({ path: 'lines.0.deliveryChallanLineId', code: 'item_mismatch' }),
        ]);
      });

      it('a challan cancelled after the draft was saved blocks the post', async () => {
        const dc = await steelChallan('10');
        const draft = await create(invoiceOf(dc, '10'));
        await cancelChallan(tdb.db, co, dc.id);
        const response = await postInvoice(draft.id);
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'deliveryChallanIds.0', code: 'reference_cancelled' }),
        ]);
      });
    });

    describe('billable quantity', () => {
      it('refuses more than was delivered, naming what is left', async () => {
        const dc = await steelChallan('10');
        const response = await co.admin.browser.post(BASE, invoiceOf(dc, '10.5'));
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          {
            path: 'lines.0.qty',
            code: 'exceeds_billable',
            message: `Only 10 KG of STEEL on ${dc.number ?? ''} is left to invoice.`,
          },
        ]);
      });

      it('counts posted invoices only: drafts and cancelled invoices free the quantity', async () => {
        const dc = await steelChallan('10');
        const first = await create(invoiceOf(dc, '6'));
        // A draft holds nothing: a second draft of all 10 saves.
        const second = await create(invoiceOf(dc, '10'));
        expectStatus(await postInvoice(first.id), 200);
        const over = await postInvoice(second.id);
        expect(over.statusCode).toBe(400);
        expect(fieldsOf(over)[0]).toMatchObject({ path: 'lines.0.qty', code: 'exceeds_billable' });
        expect((await co.admin.browser.post(BASE, invoiceOf(dc, '4.001'))).statusCode).toBe(400);
        expectStatus(await co.admin.browser.post(BASE, invoiceOf(dc, '4')), 201);

        expectStatus(await cancelInvoice(first.id), 200);
        expectStatus(await postInvoice(second.id), 200);
      });

      it('sums lines of the same challan line in one invoice', async () => {
        const dc = await steelChallan('10');
        const line = invoiceOf(dc, '6').lines[0];
        if (!line) throw new Error('missing line');
        const response = await co.admin.browser.post(
          BASE,
          invoiceOf(dc, '6', { lines: [line, { ...line, qty: '5' }] }),
        );
        expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual([
          ['lines.0.qty', 'exceeds_billable'],
          ['lines.1.qty', 'exceeds_billable'],
        ]);
      });

      it('returned goods reduce what can be invoiced: 10 delivered, 4 returned, 6 left', async () => {
        const dc = await steelChallan('10');
        await setReturnedQty(tdb.db, co, dc.lineIds[0] ?? '', '4');
        const refused = await co.admin.browser.post(BASE, invoiceOf(dc, '10'));
        expect(refused.statusCode).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          {
            path: 'lines.0.qty',
            code: 'exceeds_billable',
            message: `Only 6 KG of STEEL on ${dc.number ?? ''} is left to invoice.`,
          },
        ]);
        const invoice = await create(invoiceOf(dc, '6'));
        expectStatus(await postInvoice(invoice.id), 200);
      });

      it('two posts at the same time cannot both invoice the same quantity', async () => {
        const dc = await steelChallan('10');
        const one = await create(invoiceOf(dc, '7'));
        const two = await create(invoiceOf(dc, '7'));
        const results = await Promise.all([postInvoice(one.id), postInvoice(two.id)]);
        expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
        const refused = results.find((r) => r.statusCode === 400);
        if (!refused) throw new Error('no refusal');
        expect(fieldsOf(refused)[0]).toMatchObject({ code: 'exceeds_billable' });
      });

      it('many invoices of overlapping challans posted at once never over-bill or deadlock', async () => {
        const x = await steelChallan('10');
        const y = await steelChallan('10');
        const both = (qtyX: string, qtyY: string) =>
          create({
            ...invoiceOf(x, qtyX),
            deliveryChallanIds: [y.id, x.id],
            lines: [
              {
                itemId: co.steel.id,
                qty: qtyY,
                rate: '100',
                gstRate: 18,
                deliveryChallanLineId: y.lineIds[0] ?? '',
              },
              {
                itemId: co.steel.id,
                qty: qtyX,
                rate: '100',
                gstRate: 18,
                deliveryChallanLineId: x.lineIds[0] ?? '',
              },
            ],
          });
        const drafts = await Promise.all([
          both('4', '4'),
          both('4', '4'),
          both('4', '4'),
          create(invoiceOf(x, '4')),
        ]);
        const results = await Promise.all(drafts.map((draft) => postInvoice(draft.id)));
        const posted = results.filter((r) => r.statusCode === 200).length;
        expect(results.every((r) => r.statusCode === 200 || r.statusCode === 400)).toBe(true);
        // x holds 10: at most two invoices of 4 fit.
        expect(posted).toBe(2);
      });
    });

    describe('sales order and decimals', () => {
      it('the sales order must be of the customer and confirmed (not draft, not cancelled)', async () => {
        const dc = await steelChallan('10');
        const line = { itemId: co.steel.id, qty: '10', rate: '100', gstRate: 18 };
        const confirmed = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          lines: [line],
        });
        const delivered = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          status: 'DELIVERED',
          lines: [line],
        });
        const otherCustomer = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerGj.id,
          lines: [line],
        });
        const draft = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          status: 'DRAFT',
          lines: [line],
        });
        const cancelled = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          status: 'CANCELLED',
          lines: [line],
        });
        const ok = await create(invoiceOf(dc, '1', { salesOrderId: confirmed.id }));
        expect(ok.salesOrder).toEqual({ id: confirmed.id, number: confirmed.number });
        expectStatus(
          await co.admin.browser.post(BASE, invoiceOf(dc, '1', { salesOrderId: delivered.id })),
          201,
        );
        for (const [order, code] of [
          [otherCustomer, 'customer_mismatch'],
          [draft, 'not_posted'],
          [cancelled, 'reference_cancelled'],
        ] as const) {
          const response = await co.admin.browser.post(
            BASE,
            invoiceOf(dc, '1', { salesOrderId: order.id }),
          );
          expect(fieldsOf(response)).toEqual([
            expect.objectContaining({ path: 'salesOrderId', code }),
          ]);
        }
      });

      it('with a sales order, each challan must be of that order or of none', async () => {
        const line = { itemId: co.steel.id, qty: '10', rate: '100', gstRate: 18 };
        const orderA = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          lines: [line],
        });
        const orderB = await seedSalesOrder(tdb.db, co, {
          customerId: co.customerMh.id,
          lines: [line],
        });
        const ofA = await seedChallan(tdb.db, co, {
          customerId: co.customerMh.id,
          salesOrderId: orderA.id,
          lines: [{ itemId: co.steel.id, qty: '10' }],
        });
        const ofNone = await steelChallan('10');
        const ofB = await seedChallan(tdb.db, co, {
          customerId: co.customerMh.id,
          salesOrderId: orderB.id,
          lines: [{ itemId: co.steel.id, qty: '10' }],
        });

        const mixed = await co.admin.browser.post(
          BASE,
          invoiceOf(ofA, '1', {
            salesOrderId: orderA.id,
            deliveryChallanIds: [ofA.id, ofNone.id, ofB.id],
          }),
        );
        expect(mixed.statusCode).toBe(400);
        expect(fieldsOf(mixed)).toEqual([
          {
            path: 'deliveryChallanIds.2',
            code: 'order_mismatch',
            message: `Delivery challan ${ofB.number ?? ''} is for another sales order. Remove it, or change the invoice's sales order.`,
          },
        ]);

        await create(
          invoiceOf(ofA, '1', { salesOrderId: orderA.id, deliveryChallanIds: [ofA.id, ofNone.id] }),
        );
        // Without a sales order on the invoice, challans of any order may be mixed.
        await create(invoiceOf(ofA, '1', { deliveryChallanIds: [ofA.id, ofB.id] }));

        // Re-checked at post time.
        const draft = await create(invoiceOf(ofNone, '1', { salesOrderId: orderA.id }));
        await tdb.db
          .update(deliveryChallans)
          .set({ salesOrderId: orderB.id })
          .where(eq(deliveryChallans.id, ofNone.id));
        const posted = await postInvoice(draft.id);
        expect(posted.statusCode).toBe(400);
        expect(fieldsOf(posted)).toEqual([
          expect.objectContaining({ path: 'deliveryChallanIds.0', code: 'order_mismatch' }),
        ]);
      });

      it('a quantity may not use more decimals than the unit allows', async () => {
        const dc = await seedChallan(tdb.db, co, {
          customerId: co.customerMh.id,
          lines: [{ itemId: co.bolt.id, qty: '10' }],
        });
        const response = await co.admin.browser.post(BASE, {
          ...invoiceOf(dc, '1'),
          lines: [
            {
              itemId: co.bolt.id,
              qty: '1.5',
              rate: '12.5',
              gstRate: 12,
              deliveryChallanLineId: dc.lineIds[0] ?? '',
            },
          ],
        });
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'lines.0.qty', code: 'too_many_decimals' }),
        ]);
      });
    });
  },
);

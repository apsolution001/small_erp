/**
 * What a sales invoice may still take after goods came back from the customer: delivered − returned
 * (POSTED sales returns) − invoiced on other posted invoices, on save and at post; the invoice
 * form's challan picker and billable lines follow the same rule. A cancelled return gives the
 * quantity back, a return after the invoice leaves the invoice as it is, a return and an invoice
 * posted at the same moment stay consistent, and the limit counts pieces when boxes are used.
 * Challans, returns and invoices go through their real APIs.
 */
import {
  optionsResponseSchema,
  salesInvoiceBillableSchema,
  type Customer,
  type DeliveryChallan,
  type Uom,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { deliveryChallanLines } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { inLockOrder } from '../../documents/lock-queue.test-support.js';
import {
  act,
  addBoxedItem,
  addUnit,
  create,
  DELIVERY_CHALLAN,
  fetched,
  first,
  posted,
  priced,
  quantity,
  read,
  SALES_INVOICE,
  SALES_RETURN,
  tryAct,
  tryCreate,
  tryEdit,
} from '../../documents/second-unit.test-support.js';
import {
  addCustomer,
  fieldsOf,
  onHand,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'sales invoices after a sales return (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: SalesCompany;
    let box: Uom;
    let customerNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpSalesCompany(app, tdb.db, 'Invoice After Return Co');
      box = await addUnit(co, 'BOX', 0);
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

    const delivered = (lines: object[], customer: Customer = co.customerMh) =>
      posted(co, DELIVERY_CHALLAN, {
        customerId: customer.id,
        documentDate: '2026-12-06',
        warehouseId: co.warehouse.id,
        lines,
      });
    const delivered100 = () => delivered([quantity(co.steel, '100')]);

    const lineId = (challan: DeliveryChallan, index: number) => challan.lines[index]?.id ?? '';

    /** Quantities of the challan's lines by position. */
    const returnOf = (challan: DeliveryChallan, qtys: Record<number, string>, unit?: Uom) => ({
      deliveryChallanId: challan.id,
      documentDate: '2026-12-08',
      lines: Object.entries(qtys).map(([index, qty]) => ({
        deliveryChallanLineId: lineId(challan, Number(index)),
        qty,
        ...(unit ? { uomId: unit.id } : {}),
      })),
    });
    const takeBack = (challan: DeliveryChallan, qtys: Record<number, string>) =>
      posted(co, SALES_RETURN, returnOf(challan, qtys));

    const invoiceOf = (challan: DeliveryChallan, lines: object[]) => ({
      customerId: challan.customer.id,
      deliveryChallanIds: [challan.id],
      documentDate: '2026-12-09',
      lines: lines.map((line, index) => ({
        deliveryChallanLineId: lineId(challan, index),
        ...line,
      })),
    });
    const steelInvoice = (challan: DeliveryChallan, qty: string) =>
      invoiceOf(challan, [priced(co.steel, qty, '100')]);

    const onlyLeft = (challan: DeliveryChallan, left: string) => [
      {
        path: 'lines.0.qty',
        code: 'exceeds_billable',
        message: `Only ${left} ${first(challan.lines).item.uomCode} of ${first(challan.lines).item.code} on ${challan.number ?? ''} is left to invoice.`,
      },
    ];

    async function expectRefused(challan: DeliveryChallan, body: object, left: string) {
      const response = await tryCreate(co, SALES_INVOICE, body);
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(onlyLeft(challan, left));
    }

    /** `delivered invoiced billable` of every line, as the invoice form gets them. */
    async function billable(challan: DeliveryChallan): Promise<string[]> {
      const url = `${SALES_INVOICE.url}/billable/${challan.id}`;
      const { lines } = await fetched(co, url, salesInvoiceBillableSchema);
      return lines.map((line) => `${line.deliveredQty} ${line.invoicedQty} ${line.billableQty}`);
    }

    it('100 delivered, 40 returned: 61 is refused, 60 is accepted, then nothing is left', async () => {
      const challan = await delivered100();
      const before = await onHand(tdb.db, co, co.steel.id, co.warehouse.id);
      await takeBack(challan, { 0: '40' });
      expect(await billable(challan)).toEqual(['100.000 0.000 60.000']);
      await expectRefused(challan, steelInvoice(challan, '61'), '60');
      await expectRefused(challan, steelInvoice(challan, '60.001'), '60');
      const invoice = await create(co, SALES_INVOICE, steelInvoice(challan, '60'));
      const tooMuch = await tryEdit(co, SALES_INVOICE, invoice.id, steelInvoice(challan, '61'));
      expect(fieldsOf(tooMuch)).toEqual(onlyLeft(challan, '60'));
      expect((await act(co, SALES_INVOICE, invoice.id, 'post')).status).toBe('POSTED');
      expect(await billable(challan)).toEqual(['100.000 60.000 0.000']);
      await expectRefused(challan, steelInvoice(challan, '0.001'), '0');
      // Invoices never move stock: only the return brought 40 back.
      expect(Number(await onHand(tdb.db, co, co.steel.id, co.warehouse.id))).toBe(
        Number(before) + 40,
      );
    });

    it('a draft for 100 cannot be posted once 40 came back; it stays a draft', async () => {
      const challan = await delivered100();
      const draft = await create(co, SALES_INVOICE, steelInvoice(challan, '100'));
      await takeBack(challan, { 0: '40' });
      const refused = await tryAct(co, SALES_INVOICE, draft.id, 'post');
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)).toEqual(onlyLeft(challan, '60'));
      expect(draft).toMatchObject({ status: 'DRAFT', number: null });
      expect(await read(co, SALES_INVOICE, draft.id)).toEqual(draft);

      const less = await tryEdit(co, SALES_INVOICE, draft.id, steelInvoice(challan, '60'));
      expect(less.statusCode).toBe(200);
      await act(co, SALES_INVOICE, draft.id, 'post');
    });

    it('only a posted return counts: a draft return takes nothing, a cancelled one gives back', async () => {
      const challan = await delivered100();
      const back = await create(co, SALES_RETURN, returnOf(challan, { 0: '40' }));
      expect(await billable(challan)).toEqual(['100.000 0.000 100.000']);
      await act(co, SALES_RETURN, back.id, 'post');
      await expectRefused(challan, steelInvoice(challan, '100'), '60');
      await act(co, SALES_RETURN, back.id, 'cancel');
      expect(await billable(challan)).toEqual(['100.000 0.000 100.000']);
      await expectRefused(challan, steelInvoice(challan, '100.001'), '100');
      await posted(co, SALES_INVOICE, steelInvoice(challan, '100'));
    });

    it('invoiced 100, then 40 returned: the invoice is unchanged and nothing is left', async () => {
      const challan = await delivered100();
      const invoice = await posted(co, SALES_INVOICE, steelInvoice(challan, '100'));
      await takeBack(challan, { 0: '40' });
      expect(await read(co, SALES_INVOICE, invoice.id)).toEqual(invoice);
      // 100 − 40 − 100 is below zero: shown as 0, never as a negative quantity.
      expect(await billable(challan)).toEqual(['100.000 100.000 0.000']);
      await expectRefused(challan, steelInvoice(challan, '1'), '0');
      // The invoice cancelled: what stayed is billable again, not the returned part.
      await act(co, SALES_INVOICE, invoice.id, 'cancel');
      expect(await billable(challan)).toEqual(['100.000 0.000 60.000']);
      await expectRefused(challan, steelInvoice(challan, '61'), '60');
      await posted(co, SALES_INVOICE, steelInvoice(challan, '60'));
    });

    describe('a return and an invoice posted at the same moment', () => {
      async function drafts() {
        const challan = await delivered100();
        const back = await create(co, SALES_RETURN, returnOf(challan, { 0: '40' }));
        const invoice = await create(co, SALES_INVOICE, steelInvoice(challan, '100'));
        return {
          challan,
          back,
          invoice,
          postReturn: () => tryAct(co, SALES_RETURN, back.id, 'post'),
          postInvoice: () => tryAct(co, SALES_INVOICE, invoice.id, 'post'),
        };
      }

      it('the return first: the waiting invoice of 100 sees it and is refused', async () => {
        const { challan, invoice, postReturn, postInvoice } = await drafts();
        const [returned, billed] = await inLockOrder(
          tdb.db,
          deliveryChallanLines,
          lineId(challan, 0),
          [postReturn, postInvoice],
        );
        expect([returned?.statusCode, billed?.statusCode]).toEqual([200, 400]);
        if (billed) expect(fieldsOf(billed)).toEqual(onlyLeft(challan, '60'));
        expect(await read(co, SALES_INVOICE, invoice.id)).toMatchObject({
          status: 'DRAFT',
          number: null,
        });
      });

      it('the invoice first: both are posted, like a return after the invoice', async () => {
        const { challan, postReturn, postInvoice } = await drafts();
        const results = await inLockOrder(tdb.db, deliveryChallanLines, lineId(challan, 0), [
          postInvoice,
          postReturn,
        ]);
        expect(results.map((response) => response.statusCode)).toEqual([200, 200]);
        expect(await billable(challan)).toEqual(['100.000 100.000 0.000']);
      });

      it('a return being cancelled first: the waiting invoice of 100 is accepted', async () => {
        const { challan, back, postReturn, postInvoice } = await drafts();
        expect((await postReturn()).statusCode).toBe(200);
        const results = await inLockOrder(tdb.db, deliveryChallanLines, lineId(challan, 0), [
          () => tryAct(co, SALES_RETURN, back.id, 'cancel'),
          postInvoice,
        ]);
        expect(results.map((response) => response.statusCode)).toEqual([200, 200]);
      });

      it('in any order the return posts and the invoice posts or names 60; never an error', async () => {
        for (let round = 0; round < 5; round += 1) {
          const { challan, invoice, postReturn, postInvoice } = await drafts();
          const [returned, billed] = await Promise.all([postReturn(), postInvoice()]);
          expect(returned.statusCode, returned.body).toBe(200);
          if (billed.statusCode !== 200) {
            expect(billed.statusCode, billed.body).toBe(400);
            expect(fieldsOf(billed)).toEqual(onlyLeft(challan, '60'));
          }
          expect((await read(co, SALES_INVOICE, invoice.id)).status).toBe(
            billed.statusCode === 200 ? 'POSTED' : 'DRAFT',
          );
        }
      });
    });

    describe('the challan picker', () => {
      /** A customer of its own, so the picker answers this test's challans only. */
      function newCustomer(): Promise<Customer> {
        customerNo += 1;
        return addCustomer(co, `CUS-${String(customerNo)}`, '27');
      }

      async function offered(customer: Customer): Promise<string[]> {
        const url = `${SALES_INVOICE.url}/challan-options?customerId=${customer.id}`;
        return (await fetched(co, url, optionsResponseSchema)).items.map((item) => item.id);
      }

      it('hides a fully returned challan and shows it again when the return is cancelled', async () => {
        const customer = await newCustomer();
        const challan = await delivered([quantity(co.steel, '10')], customer);
        await takeBack(challan, { 0: '4' });
        expect(await offered(customer)).toEqual([challan.id]);
        const rest = await takeBack(challan, { 0: '6' });
        expect(await offered(customer)).toEqual([]);
        expect(await billable(challan)).toEqual(['10.000 0.000 0.000']);
        await act(co, SALES_RETURN, rest.id, 'cancel');
        expect(await offered(customer)).toEqual([challan.id]);
      });

      it('hides a challan partly returned with the rest invoiced, not one with a rest', async () => {
        const customer = await newCustomer();
        const done = await delivered([quantity(co.steel, '10')], customer);
        const open = await delivered([quantity(co.steel, '10')], customer);
        for (const challan of [done, open]) await takeBack(challan, { 0: '4' });
        await posted(co, SALES_INVOICE, steelInvoice(done, '6'));
        const invoice = await posted(co, SALES_INVOICE, steelInvoice(open, '5.999'));
        expect(await billable(open)).toEqual(['10.000 5.999 0.001']);
        expect(await offered(customer)).toEqual([open.id]);
        await act(co, SALES_INVOICE, invoice.id, 'cancel');
        expect((await offered(customer)).length).toBe(1);
      });

      it('decides line by line: one line returned, the other invoiced', async () => {
        const customer = await newCustomer();
        const lines = [quantity(co.steel, '10'), quantity(co.bolt, '4')];
        const challan = await delivered(lines, customer);
        await takeBack(challan, { 0: '10' });
        expect(await offered(customer)).toEqual([challan.id]);
        expect(await billable(challan)).toEqual(['10.000 0.000 0.000', '4.000 0.000 4.000']);
        const bolts = { ...priced(co.bolt, '4', '12'), deliveryChallanLineId: lineId(challan, 1) };
        await posted(co, SALES_INVOICE, invoiceOf(challan, [bolts]));
        expect(await offered(customer)).toEqual([]);
      });

      it('stays hidden when an invoiced challan has goods returned later', async () => {
        const customer = await newCustomer();
        const challan = await delivered([quantity(co.steel, '10')], customer);
        await posted(co, SALES_INVOICE, steelInvoice(challan, '10'));
        await takeBack(challan, { 0: '4' });
        expect(await offered(customer)).toEqual([]);
      });
    });

    it('boxes of 12: 10 BOX delivered, 3 BOX and 4 pieces returned leave 80 pieces', async () => {
      const clip = await addBoxedItem(co, 'CLIP', box);
      await seedStock(tdb.db, co, clip.id, co.warehouse.id, '120');
      const challan = await delivered([quantity(clip, '10', box)]);
      await posted(co, SALES_RETURN, returnOf(challan, { 0: '3' }, box));
      await takeBack(challan, { 0: '4' });
      expect(await billable(challan)).toEqual(['120.000 0.000 80.000']);
      const clips = (qty: string, unit?: Uom) =>
        invoiceOf(challan, [priced(clip, qty, '10', unit)]);
      await expectRefused(challan, clips('7', box), '80');
      await expectRefused(challan, clips('81'), '80');
      const boxes = await posted(co, SALES_INVOICE, clips('6', box));
      expect(first(boxes.lines)).toMatchObject({ qty: '72.000', enteredQty: '6.000' });
      await expectRefused(challan, clips('9'), '8');
      await posted(co, SALES_INVOICE, clips('8'));
      expect(await billable(challan)).toEqual(['120.000 80.000 0.000']);
      expect(await onHand(tdb.db, co, clip.id, co.warehouse.id)).toBe('40.000');
    });
  },
);

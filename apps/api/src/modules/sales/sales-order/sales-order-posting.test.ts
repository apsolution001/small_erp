/**
 * Sales orders of a company that does not require posting them (owner 2026-12-23): saving posts the
 * order in the same transaction (number, CONFIRMED, ONE audit row) with only the create / edit
 * permission; an older draft is posted by its next save or by Post; a confirmed order stays
 * editable until a delivery challan or sales invoice of any status refers to it, keeping its
 * number, status and month. `editable` of the detail answer must always agree with what PATCH does.
 * The quotation of an order: sales-order-quotation.test.ts.
 */
import {
  salesInvoiceSchema,
  salesOrderSchema,
  type SalesOrder,
  type SalesOrderInput,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, salesOrders, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { signInWithRole } from '../../settings/users/test-support.js';
import {
  errorOf,
  expectStatus,
  fieldsOf,
  seedStock,
  setSalesPosting,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { seedChallan } from '../sales-invoice/test-support.js';
import {
  actOnChallan,
  actOnOrder,
  CHALLANS_URL,
  createChallanFor,
  createOrder,
  editOrder,
  ORDERS_URL,
  patchOrder,
  readOrder,
  tryCreateOrder,
} from './test-support.js';

const INVOICES_URL = '/api/sales/invoices';

describe.skipIf(testDatabaseUrl() === null)(
  'sales orders posted by saving (needs the test database)',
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
      a = await setUpSalesCompany(app, tdb.db, 'Order Posting A');
      b = await setUpSalesCompany(app, tdb.db, 'Order Posting B');
      await seedStock(tdb.db, a, a.steel.id, a.warehouse.id, '1000');
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
      expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const postingOff = (co: SalesCompany) =>
      setSalesPosting(co, { salesOrderPostingRequired: false });
    const postingOn = (co: SalesCompany) => setSalesPosting(co);

    /** A DRAFT saved while posting was still required; posting is off afterwards. */
    async function olderDraft(overrides: Partial<SalesOrderInput> = {}): Promise<SalesOrder> {
      await postingOn(a);
      const draft = await createOrder(a, overrides);
      expect(draft).toMatchObject({ status: 'DRAFT', number: null, editable: true });
      await postingOff(a);
      return draft;
    }

    /** Every audit row of one sales order, whatever the action. */
    function auditsOf(id: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityType, 'salesOrder'), eq(auditLog.entityId, id)));
    }

    const actionsOf = async (id: string) => (await auditsOf(id)).map((row) => row.action).sort();

    describe('create', () => {
      it('answers a CONFIRMED order with its number and posting time, in one audit row', async () => {
        await postingOff(a);
        const order = await createOrder(a, { documentDate: '2026-01-15' });
        expect(order).toMatchObject({
          status: 'CONFIRMED',
          number: 'SOR-0126-0000',
          cancelledAt: null,
          editable: true,
          grandTotal: '1770.00',
        });
        expect(order.postedAt).not.toBeNull();
        expect(await readOrder(a, order.id)).toEqual(order);
        const [stored] = await tdb.db
          .select()
          .from(salesOrders)
          .where(eq(salesOrders.id, order.id));
        expect(stored).toMatchObject({ companyId: a.companyId, postedBy: a.userId });

        const rows = await auditsOf(order.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          action: 'sales.order.create',
          userId: a.userId,
          companyId: a.companyId,
          changes: {
            customerId: { to: a.customerMh.id },
            grandTotal: { to: '1770.00' },
            number: { to: 'SOR-0126-0000' },
            status: { to: 'CONFIRMED' },
          },
        });
        // Confirming an order never moves stock.
        const ledger = await tdb.db
          .select()
          .from(stockLedger)
          .where(eq(stockLedger.documentId, order.id));
        expect(ledger).toEqual([]);
      });

      it('needs only the create permission; Post itself stays refused', async () => {
        await addRole(a.admin, 'Order Creator', ['sales.order.view', 'sales.order.create']);
        const creator = await signInWithRole(app, a.admin, 'Order Creator');
        const draft = await olderDraft();
        const created = await createOrder(a, {}, creator);
        expect(created.status).toBe('CONFIRMED');
        expect(created.number).toMatch(/^SOR-1226-\d{4}$/);
        const [stored] = await tdb.db
          .select()
          .from(salesOrders)
          .where(eq(salesOrders.id, created.id));
        expect(stored?.postedBy).toBe(creator.id);

        const post = await creator.browser.post(`${ORDERS_URL}/${draft.id}/post`);
        expect(post.statusCode).toBe(403);
        expect((await readOrder(a, draft.id)).status).toBe('DRAFT');
      });

      it('a refused save uses no number: the next one is consecutive', async () => {
        await postingOff(a);
        const first = await createOrder(a, { documentDate: '2026-02-03' });
        const refused = await tryCreateOrder(a, {
          documentDate: '2026-02-04',
          lines: [{ itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 12 }],
        });
        expect(refused.statusCode).toBe(400);
        const second = await createOrder(a, { documentDate: '2026-02-05' });
        expect([first.number, second.number]).toEqual(['SOR-0226-0000', 'SOR-0226-0001']);
      });

      // The audit row is written after the number was taken, so this save breaks halfway.
      it('a save that fails after its number was taken leaves no order and no gap', async () => {
        await postingOff(a);
        const first = await createOrder(a, { documentDate: '2026-03-03' });
        await tdb.db.execute(
          sql`alter table audit_log add constraint test_refuse_action check (action <> 'sales.order.create') not valid`,
        );
        try {
          const failed = await tryCreateOrder(a, { documentDate: '2026-03-04' });
          // The API's safety net for a CHECK violation: 400 without any field.
          expect(failed.statusCode, failed.body).toBe(400);
          expect(fieldsOf(failed)).toEqual([]);
        } finally {
          await tdb.db.execute(sql`alter table audit_log drop constraint test_refuse_action`);
        }
        const left = await tdb.db
          .select()
          .from(salesOrders)
          .where(
            and(eq(salesOrders.companyId, a.companyId), eq(salesOrders.documentDate, '2026-03-04')),
          );
        expect(left).toEqual([]);
        const second = await createOrder(a, { documentDate: '2026-03-05' });
        expect([first.number, second.number]).toEqual(['SOR-0326-0000', 'SOR-0326-0001']);
      });
    });

    describe('an older draft', () => {
      it('is posted by an unchanged save, audited as a post', async () => {
        const draft = await olderDraft({ documentDate: '2026-04-10' });
        const confirmed = await editOrder(a, draft.id, { documentDate: '2026-04-10' });
        expect(confirmed).toMatchObject({
          status: 'CONFIRMED',
          number: 'SOR-0426-0000',
          editable: true,
        });
        expect(confirmed.postedAt).not.toBeNull();
        expect(confirmed.lines).toEqual(draft.lines);

        const rows = await auditsOf(draft.id);
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.action === 'sales.order.post')?.changes).toEqual({
          number: { to: 'SOR-0426-0000' },
          status: { from: 'DRAFT', to: 'CONFIRMED' },
        });
      });

      it('is posted by a changed save, in the month of its new date, with one audit row', async () => {
        const draft = await olderDraft({ documentDate: '2026-04-20' });
        const confirmed = await editOrder(a, draft.id, {
          documentDate: '2026-05-02',
          customerPoNo: 'PO-77',
        });
        expect(confirmed).toMatchObject({
          status: 'CONFIRMED',
          number: 'SOR-0526-0000',
          documentDate: '2026-05-02',
          customerPoNo: 'PO-77',
        });
        const rows = await auditsOf(draft.id);
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.action === 'sales.order.update')?.changes).toEqual({
          documentDate: { from: '2026-04-20', to: '2026-05-02' },
          customerPoNo: { from: null, to: 'PO-77' },
          number: { to: 'SOR-0526-0000' },
          status: { from: 'DRAFT', to: 'CONFIRMED' },
        });
      });

      it('is posted by a user who may edit but not post', async () => {
        const draft = await olderDraft();
        await addRole(a.admin, 'Order Editor', ['sales.order.view', 'sales.order.edit']);
        const editor = await signInWithRole(app, a.admin, 'Order Editor');
        const response = await patchOrder(a, draft.id, {}, editor);
        expectStatus(response, 200);
        expect(salesOrderSchema.parse(response.json()).status).toBe('CONFIRMED');
      });

      it('stays a draft until then, and the Post route still posts it once', async () => {
        const draft = await olderDraft();
        expect(await readOrder(a, draft.id)).toEqual(draft);
        const confirmed = await actOnOrder(a, draft.id, 'post');
        expect(confirmed).toMatchObject({ status: 'CONFIRMED', editable: true });
        expect(confirmed.number).toMatch(/^SOR-1226-\d{4}$/);
        const again = await a.admin.browser.post(`${ORDERS_URL}/${draft.id}/post`);
        expect(again.statusCode).toBe(409);
        expect(errorOf(again).message).toBe('This sales order is already posted.');
        expect(await actionsOf(draft.id)).toEqual(['sales.order.create', 'sales.order.post']);
      });
    });

    describe('each company has its own switch', () => {
      it("B still saves drafts, and A's confirmed order is not found from B", async () => {
        await postingOff(a);
        const own = await createOrder(a);
        expect((await createOrder(b)).status).toBe('DRAFT');
        expect((await patchOrder(b, own.id, { notes: 'From B' })).statusCode).toBe(404);
        expect((await b.admin.browser.get(`${ORDERS_URL}/${own.id}`)).statusCode).toBe(404);
        expect(await readOrder(a, own.id)).toEqual(own);
      });
    });

    describe('editing a confirmed order', () => {
      let edits = 0;

      /** `editable` says yes, and a real change is saved: number, status and posting time stay. */
      async function expectEditable(id: string): Promise<void> {
        const before = await readOrder(a, id);
        expect(before.editable).toBe(true);
        edits += 1;
        const notes = `Edit ${edits}`;
        const response = await patchOrder(a, id, { notes });
        expect(response.statusCode, response.body).toBe(200);
        const { number, status, postedAt } = before;
        expect(salesOrderSchema.parse(response.json())).toMatchObject({
          notes,
          number,
          status,
          postedAt,
          editable: true,
        });
      }

      /** `editable` says no, and the same change is a 409 that writes nothing. The message. */
      async function refusedEdit(id: string): Promise<string> {
        const before = await readOrder(a, id);
        expect(before.editable).toBe(false);
        const response = await patchOrder(a, id, { notes: 'Must not be saved' });
        expect(response.statusCode, response.body).toBe(409);
        expect(errorOf(response).code).toBe('not_allowed');
        expect(await readOrder(a, id)).toEqual(before);
        return errorOf(response).message;
      }

      const wayOut =
        "refers to this sales order, so it can't be changed. Cancel this sales order and create a new one.";

      it('keeps number, status and posting time, recomputes amounts, audits the fields only', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        const edited = await editOrder(a, order.id, {
          customerId: a.customerGj.id,
          lines: [{ itemId: a.steel.id, qty: '4', rate: '50', discountPct: '0', gstRate: 5 }],
        });
        expect(edited).toMatchObject({
          number: order.number,
          status: 'CONFIRMED',
          postedAt: order.postedAt,
          customer: { id: a.customerGj.id },
          taxMode: 'INTER',
          igstTotal: '10.00',
          grandTotal: '210.00',
          editable: true,
        });
        expect(edited.lines.map((line) => [line.qty, line.pendingQty])).toEqual([
          ['4.000', '4.000'],
        ]);
        const rows = await auditsOf(order.id);
        expect(rows).toHaveLength(2);
        const update = rows.find((row) => row.action === 'sales.order.update');
        expect(update?.changes).toMatchObject({ grandTotal: { from: '1770.00', to: '210.00' } });
        expect(update?.changes).not.toHaveProperty('number');
        expect(update?.changes).not.toHaveProperty('status');
      });

      it('an unchanged save writes nothing', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        expect(await editOrder(a, order.id)).toEqual(order);
        expect(await actionsOf(order.id)).toEqual(['sales.order.create']);
      });

      it('takes another day of the same month; another month or year is a field error', async () => {
        await postingOff(a);
        const order = await createOrder(a, { documentDate: '2026-06-15' });
        const moved = await editOrder(a, order.id, { documentDate: '2026-06-01' });
        expect(moved).toMatchObject({ documentDate: '2026-06-01', number: order.number });

        for (const documentDate of ['2026-07-01', '2026-05-31', '2025-06-15']) {
          const response = await patchOrder(a, order.id, { documentDate });
          expect(response.statusCode, documentDate).toBe(400);
          expect(fieldsOf(response), documentDate).toEqual([
            {
              path: 'documentDate',
              code: 'number_month_mismatch',
              message: `${order.number ?? ''} is numbered for 06/2026. Choose a date in that month, or cancel this document and create a new one.`,
            },
          ]);
        }
        expect(await readOrder(a, order.id)).toEqual(moved);
      });

      it('is refused while a draft challan refers to it; allowed again once that is deleted', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        await expectEditable(order.id);
        // The edit replaced the lines: the challan takes the line ids as they are now.
        const challan = await createChallanFor(a, await readOrder(a, order.id), '4');
        expect(await refusedEdit(order.id)).toBe(
          "A draft delivery challan refers to this sales order, so it can't be changed. Delete that draft first.",
        );
        expectStatus(
          await a.admin.browser.request({ method: 'DELETE', url: `${CHALLANS_URL}/${challan.id}` }),
          204,
        );
        await expectEditable(order.id);
      });

      it.each([
        { delivered: 'partly', qty: '4', status: 'PARTLY_DELIVERED' },
        { delivered: 'fully', qty: '10', status: 'DELIVERED' },
      ])(
        'is refused once $delivered delivered, and stays refused after that challan is cancelled',
        async ({ qty, status }) => {
          await postingOff(a);
          const order = await createOrder(a);
          const draft = await createChallanFor(a, order, qty);
          const challan = await actOnChallan(a, draft.id, 'post');
          expect((await readOrder(a, order.id)).status).toBe(status);
          expect(await refusedEdit(order.id)).toBe(
            `Goods were already delivered against ${order.number ?? ''}, so it can't be changed. Cancel its delivery challans, then cancel the sales order and create a new one.`,
          );

          await actOnChallan(a, challan.id, 'cancel');
          expect((await readOrder(a, order.id)).status).toBe('CONFIRMED');
          expect(await refusedEdit(order.id)).toBe(
            `Delivery challan ${challan.number ?? ''} (cancelled) ${wayOut}`,
          );
        },
      );

      it('is refused by a sales invoice that names it: draft, posted or cancelled', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        // The goods left on a challan of their own, so only the invoice refers to the order.
        const challan = await seedChallan(tdb.db, a, {
          customerId: a.customerMh.id,
          lines: [{ itemId: a.steel.id, qty: '10' }],
        });
        await expectEditable(order.id);
        const created = await a.admin.browser.post(INVOICES_URL, {
          customerId: a.customerMh.id,
          deliveryChallanIds: [challan.id],
          salesOrderId: order.id,
          documentDate: '2026-12-07',
          lines: [
            {
              itemId: a.steel.id,
              qty: '10',
              rate: '150',
              gstRate: 18,
              deliveryChallanLineId: challan.lineIds[0],
            },
          ],
        });
        expectStatus(created, 201);
        const { id } = salesInvoiceSchema.parse(created.json());
        expect(await refusedEdit(order.id)).toBe(
          "A draft sales invoice refers to this sales order, so it can't be changed. Delete that draft first.",
        );

        const posted = await a.admin.browser.post(`${INVOICES_URL}/${id}/post`);
        expectStatus(posted, 200);
        const number = salesInvoiceSchema.parse(posted.json()).number ?? '';
        expect(await refusedEdit(order.id)).toBe(`Sales invoice ${number} ${wayOut}`);

        expectStatus(await a.admin.browser.post(`${INVOICES_URL}/${id}/cancel`), 200);
        expect(await refusedEdit(order.id)).toBe(`Sales invoice ${number} (cancelled) ${wayOut}`);
      });

      it('is locked while posting is required, and open again when it is switched off', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        await expectEditable(order.id);
        await postingOn(a);
        expect(await refusedEdit(order.id)).toBe(
          "This sales order is posted, so it can't be changed. Cancel it instead.",
        );
        // The quotation switch does not open it.
        await setSalesPosting(a, { quotationPostingRequired: false });
        expect((await readOrder(a, order.id)).editable).toBe(false);
        await postingOff(a);
        await expectEditable(order.id);
      });

      it('a cancelled one is never editable, and a confirmed one is never deleted', async () => {
        await postingOff(a);
        const order = await createOrder(a);
        const remove = await a.admin.browser.request({
          method: 'DELETE',
          url: `${ORDERS_URL}/${order.id}`,
        });
        expect(remove.statusCode).toBe(409);
        expect(errorOf(remove).message).toBe(
          "This sales order is posted, so it can't be deleted. Cancel it instead.",
        );
        await actOnOrder(a, order.id, 'cancel');
        expect(await refusedEdit(order.id)).toBe(
          "This sales order is cancelled, so it can't be changed.",
        );
      });
    });
  },
);

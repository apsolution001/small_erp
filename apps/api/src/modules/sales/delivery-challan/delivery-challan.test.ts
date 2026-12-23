/**
 * Delivery challans: draft CRUD and references, sales order rules on save, posting (DCH number,
 * stock OUT ledger rows + balances, SO delivered qty and status PARTLY_DELIVERED / DELIVERED),
 * negative stock blocked with a full rollback (no number used), over-delivery on post and two
 * posts at once against one SO, cancel (stock back, SO qty back; refused while a sales return or
 * invoice refers to it), returnable lines, list, export, audit, isolation and permissions.
 * `balanceDrift` is checked after every test.
 */
import {
  deliveryChallanListResponseSchema,
  deliveryChallanReturnableSchema,
  deliveryChallanSchema,
  salesOrderPendingSchema,
  salesOrderSchema,
  type DeliveryChallan,
  type DeliveryChallanInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLog,
  deliveryChallanLines,
  deliveryChallans,
  salesInvoiceDeliveryChallans,
  salesInvoices,
  salesReturns,
  stockLedger,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  addSalesWarehouse,
  deactivateMaster,
  errorOf,
  expectStatus,
  fieldsOf,
  onHand,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { insertConfirmedSalesOrder, salesOrderState, type TestSalesOrder } from './test-support.js';

const BASE = '/api/sales/delivery-challans';

describe.skipIf(testDatabaseUrl() === null)('delivery challans (needs the test database)', () => {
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
    a = await setUpSalesCompany(app, tdb.db, 'Challan Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Challan Company B');
    await seedStock(tdb.db, a, a.steel.id, a.warehouse.id, '1000');
    await seedStock(tdb.db, a, a.bolt.id, a.warehouse.id, '1000');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  // ---------- helpers ----------

  /** A company with stock: 100 KG steel and 50 NOS bolts in its main warehouse. */
  async function stockedCompany(name: string): Promise<SalesCompany> {
    const co = await setUpSalesCompany(app, tdb.db, name);
    await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '100');
    await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '50');
    return co;
  }

  /** A confirmed SO of the MH customer: steel 10 KG + bolt 4 NOS. */
  function confirmedSo(co: SalesCompany, steelQty = '10'): Promise<TestSalesOrder> {
    return insertConfirmedSalesOrder(tdb.db, co, [
      { itemId: co.steel.id, qty: steelQty },
      { itemId: co.bolt.id, qty: '4' },
    ]);
  }

  function freeInput(co: SalesCompany, overrides: Partial<DeliveryChallanInput> = {}) {
    return {
      customerId: co.customerMh.id,
      documentDate: '2026-12-06',
      warehouseId: co.warehouse.id,
      vehicleNo: 'MH12AB1234',
      transporter: 'Speed Logistics',
      notes: 'Gate 1',
      lines: [
        { itemId: co.steel.id, qty: '2.5' },
        { itemId: co.bolt.id, qty: '3' },
      ],
      ...overrides,
    } satisfies DeliveryChallanInput;
  }

  /** A challan body against `so`: steel line `steelQty` (+ bolt `boltQty` when given). */
  function soInput(
    co: SalesCompany,
    so: TestSalesOrder,
    steelQty: string,
    boltQty?: string,
  ): DeliveryChallanInput {
    const [steelLine, boltLine] = so.lineIds;
    return freeInput(co, {
      salesOrderId: so.id,
      lines: [
        { itemId: co.steel.id, qty: steelQty, salesOrderLineId: steelLine ?? null },
        ...(boltQty === undefined
          ? []
          : [{ itemId: co.bolt.id, qty: boltQty, salesOrderLineId: boltLine ?? null }]),
      ],
    });
  }

  async function createDc(co: SalesCompany, body: object): Promise<DeliveryChallan> {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return deliveryChallanSchema.parse(response.json());
  }

  /** Drafts saved before a draft held its quantity: together more than the SO has. */
  async function setDraftQty(drafts: readonly DeliveryChallan[], qty: string): Promise<void> {
    for (const draft of drafts) {
      await tdb.db
        .update(deliveryChallanLines)
        .set({ qty, enteredQty: qty })
        .where(eq(deliveryChallanLines.documentId, draft.id));
    }
  }

  async function postDc(co: SalesCompany, id: string): Promise<DeliveryChallan> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return deliveryChallanSchema.parse(response.json());
  }

  function patch(as: SignedInUser, id: string, body: object) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: body });
  }

  function remove(as: SignedInUser, id: string) {
    return as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  function ledgerOf(id: string) {
    return tdb.db
      .select()
      .from(stockLedger)
      .where(and(eq(stockLedger.documentType, 'deliveryChallan'), eq(stockLedger.documentId, id)));
  }

  async function stored(id: string) {
    const [row] = await tdb.db.select().from(deliveryChallans).where(eq(deliveryChallans.id, id));
    return row;
  }

  // ---------- draft ----------

  describe('draft', () => {
    it('creates a free draft (no SO): no number, no stock, audited', async () => {
      const co = await stockedCompany('DC Draft Co');
      const dc = await createDc(co, freeInput(co));
      expect(dc).toMatchObject({
        status: 'DRAFT',
        number: null,
        documentDate: '2026-12-06',
        customer: { id: co.customerMh.id, code: 'CUS-MH', stateCode: '27' },
        salesOrder: null,
        warehouse: { id: co.warehouse.id, code: 'MAIN', name: 'Main Store' },
        vehicleNo: 'MH12AB1234',
        transporter: 'Speed Logistics',
        notes: 'Gate 1',
      });
      expect(dc.lines).toEqual([
        expect.objectContaining({
          lineNo: 1,
          item: {
            id: co.steel.id,
            code: 'STEEL',
            name: 'Steel Rod',
            uomCode: 'KG',
            uomDecimals: 3,
          },
          qty: '2.500',
          returnedQty: '0.000',
          salesOrderLineId: null,
        }),
        expect.objectContaining({ lineNo: 2, qty: '3.000' }),
      ]);
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('100.000');
      expect(await ledgerOf(dc.id)).toHaveLength(0);
      expect((await co.admin.browser.get(`${BASE}/${dc.id}`)).json()).toEqual(dc);
      expect(await audits('sales.deliveryChallan.create', dc.id)).toHaveLength(1);
    });

    it('validates input and references: lengths, inactive warehouse, other-company item, decimals', async () => {
      const tooLong = await a.admin.browser.post(
        BASE,
        freeInput(a, { vehicleNo: 'X'.repeat(31), transporter: 'Y'.repeat(101) }),
      );
      expect(tooLong.statusCode).toBe(400);
      expect(fieldsOf(tooLong).map((f) => f.path)).toEqual(
        expect.arrayContaining(['vehicleNo', 'transporter']),
      );

      const old = await addSalesWarehouse(a, 'OLD-WH');
      await deactivateMaster(a, 'warehouses', old.id);
      const response = await a.admin.browser.post(
        BASE,
        freeInput(a, {
          warehouseId: old.id,
          lines: [
            { itemId: b.steel.id, qty: '1' },
            { itemId: a.bolt.id, qty: '1.5' },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(
        expect.arrayContaining([
          {
            path: 'warehouseId',
            code: 'reference_inactive',
            message: 'Warehouse OLD-WH is inactive. Choose an active one.',
          },
          expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
          { path: 'lines.1.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
        ]),
      );
    });

    it('refuses an order line without a sales order', async () => {
      const so = await confirmedSo(a);
      const response = await a.admin.browser.post(BASE, {
        ...soInput(a, so, '1'),
        salesOrderId: null,
      });
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({
          path: 'lines.0.salesOrderLineId',
          code: 'sales_order_required',
        }),
      ]);
    });

    it('against an SO: same customer, deliverable status, its own lines, same item, pending qty', async () => {
      const so = await confirmedSo(a);
      const other = await confirmedSo(a);
      const [steelLine, boltLine] = so.lineIds;

      const wrongCustomer = await a.admin.browser.post(BASE, {
        ...soInput(a, so, '1'),
        customerId: a.customerGj.id,
      });
      expect(fieldsOf(wrongCustomer)).toEqual([
        expect.objectContaining({ path: 'salesOrderId', code: 'customer_mismatch' }),
      ]);

      const lines = await a.admin.browser.post(
        BASE,
        freeInput(a, {
          salesOrderId: so.id,
          lines: [
            { itemId: a.steel.id, qty: '1', salesOrderLineId: other.lineIds[0] ?? null },
            { itemId: a.steel.id, qty: '1', salesOrderLineId: boltLine ?? null },
            { itemId: a.steel.id, qty: '1' },
            { itemId: a.steel.id, qty: '10.5', salesOrderLineId: steelLine ?? null },
          ],
        }),
      );
      expect(fieldsOf(lines)).toEqual([
        expect.objectContaining({ path: 'lines.0.salesOrderLineId', code: 'reference_not_found' }),
        {
          path: 'lines.1.itemId',
          code: 'item_mismatch',
          message: 'The sales order line is for BOLT. Use the same item.',
        },
        expect.objectContaining({ path: 'lines.2.salesOrderLineId', code: 'required' }),
        {
          path: 'lines.3.qty',
          code: 'over_delivery',
          message: `Only 10 KG is still pending on sales order ${so.number}.`,
        },
      ]);

      // A draft SO (no number) is "not found"; a DELIVERED or CANCELLED one is not deliverable.
      const draftSo = await insertConfirmedSalesOrder(
        tdb.db,
        a,
        [{ itemId: a.steel.id, qty: '1' }],
        { status: 'DRAFT', number: null },
      );
      const againstDraft = await a.admin.browser.post(BASE, {
        ...freeInput(a),
        salesOrderId: draftSo.id,
      });
      expect(fieldsOf(againstDraft)[0]).toMatchObject({
        path: 'salesOrderId',
        code: 'reference_not_found',
      });
      for (const status of ['DELIVERED', 'CANCELLED']) {
        const closed = await insertConfirmedSalesOrder(
          tdb.db,
          a,
          [{ itemId: a.steel.id, qty: '1' }],
          { status },
        );
        const response = await a.admin.browser.post(BASE, soInput(a, closed, '1'));
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'salesOrderId', code: 'not_deliverable' }),
        ]);
      }
    });

    it('updates a draft with the full input (audited); nothing changed → no audit', async () => {
      const dc = await createDc(a, freeInput(a));
      const same = await patch(a.admin, dc.id, freeInput(a));
      expect(same.json()).toEqual(dc);
      expect(await audits('sales.deliveryChallan.update', dc.id)).toHaveLength(0);

      const response = await patch(
        a.admin,
        dc.id,
        freeInput(a, { vehicleNo: '', lines: [{ itemId: a.steel.id, qty: '7' }] }),
      );
      expect(response.statusCode).toBe(200);
      expect(deliveryChallanSchema.parse(response.json())).toMatchObject({
        vehicleNo: null,
        lines: [expect.objectContaining({ lineNo: 1, qty: '7.000' })],
      });
      const [audit] = await audits('sales.deliveryChallan.update', dc.id);
      expect(audit?.changes).toMatchObject({ vehicleNo: { from: 'MH12AB1234', to: null } });
    });

    it('deletes a draft; a posted challan is never edited or deleted', async () => {
      const draft = await createDc(a, freeInput(a));
      expect((await remove(a.admin, draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('sales.deliveryChallan.delete', draft.id)).toHaveLength(1);

      const posted = await postDc(a, (await createDc(a, freeInput(a))).id);
      const edit = await patch(a.admin, posted.id, freeInput(a));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit).message).toBe(
        "This delivery challan is posted, so it can't be changed. Cancel it instead.",
      );
      expect((await remove(a.admin, posted.id)).statusCode).toBe(409);
      const again = await a.admin.browser.post(`${BASE}/${posted.id}/post`);
      expect(errorOf(again).message).toBe('This delivery challan is already posted.');
    });
  });

  // ---------- post ----------

  describe('post', () => {
    it('posts a free challan: DCH number from the document date, stock OUT ledger rows and balances', async () => {
      const co = await stockedCompany('DC Post Co');
      const draft = await createDc(co, freeInput(co, { documentDate: '2026-11-30' }));
      const posted = await postDc(co, draft.id);
      expect(posted).toMatchObject({ status: 'POSTED', number: 'DCH-1126-0000' });
      expect(posted.postedAt).not.toBeNull();
      const second = await postDc(co, (await createDc(co, freeInput(co))).id);
      expect(second.number).toBe('DCH-1226-0000');

      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('95.000');
      expect(await onHand(tdb.db, co, co.bolt.id, co.warehouse.id)).toBe('44.000');
      const ledger = await ledgerOf(posted.id);
      expect(ledger).toHaveLength(2);
      expect(ledger.find((row) => row.itemId === co.steel.id)).toMatchObject({
        qtyIn: '0.000',
        qtyOut: '2.500',
        warehouseId: co.warehouse.id,
        postingDate: '2026-11-30',
        documentLineId: posted.lines[0]?.id,
        createdBy: co.userId,
      });
      const [audit] = await audits('sales.deliveryChallan.post', posted.id);
      expect(audit?.changes).toEqual({
        number: { to: 'DCH-1126-0000' },
        status: { from: 'DRAFT', to: 'POSTED' },
      });
    });

    it('blocks negative stock: 422 insufficient_stock, full rollback, no number used', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'DC Short Co');
      await seedStock(tdb.db, co, co.steel.id, co.warehouse.id, '3');
      await seedStock(tdb.db, co, co.bolt.id, co.warehouse.id, '10');
      const so = await confirmedSo(co);
      const draft = await createDc(co, soInput(co, so, '5', '2'));

      const response = await co.admin.browser.post(`${BASE}/${draft.id}/post`);
      expect(response.statusCode).toBe(422);
      expect(errorOf(response)).toMatchObject({
        code: 'insufficient_stock',
        message: 'Only 3 KG of Steel Rod in Main Store.',
        details: {
          shortages: [
            expect.objectContaining({
              itemCode: 'STEEL',
              available: '3.000',
              requested: '5.000',
              paths: ['lines.0'],
            }),
          ],
        },
      });
      // Nothing of the post survived: still a draft, no ledger, SO untouched, stock unchanged.
      expect(await stored(draft.id)).toMatchObject({ status: 'DRAFT', number: null });
      expect(await ledgerOf(draft.id)).toHaveLength(0);
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'CONFIRMED',
        delivered: ['0.000', '0.000'],
      });
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('3.000');
      expect(await onHand(tdb.db, co, co.bolt.id, co.warehouse.id)).toBe('10.000');
      expect(await audits('sales.deliveryChallan.post', draft.id)).toHaveLength(0);

      // The number was not used up: the first successful post still gets 0000.
      const ok = await postDc(co, (await createDc(co, soInput(co, so, '3'))).id);
      expect(ok.number).toBe('DCH-1226-0000');
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('0.000');
    });

    it('delivers on the SO: delivered qty and status PARTLY_DELIVERED → DELIVERED', async () => {
      const so = await confirmedSo(a);
      const first = await postDc(a, (await createDc(a, soInput(a, so, '4', '4'))).id);
      expect(first.salesOrder).toEqual({ id: so.id, number: so.number });
      expect(first.lines[0]?.salesOrderLineId).toBe(so.lineIds[0]);
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'PARTLY_DELIVERED',
        delivered: ['4.000', '4.000'],
      });
      const [audit] = await audits('sales.deliveryChallan.post', first.id);
      expect(audit?.changes).toMatchObject({
        salesOrder: { id: so.id, status: { from: 'CONFIRMED', to: 'PARTLY_DELIVERED' } },
      });

      // Two challan lines may share one SO line; together they finish it.
      const [steelLine] = so.lineIds;
      await postDc(
        a,
        (
          await createDc(
            a,
            freeInput(a, {
              salesOrderId: so.id,
              lines: [
                { itemId: a.steel.id, qty: '2.5', salesOrderLineId: steelLine ?? null },
                { itemId: a.steel.id, qty: '3.5', salesOrderLineId: steelLine ?? null },
              ],
            }),
          )
        ).id,
      );
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'DELIVERED',
        delivered: ['10.000', '4.000'],
      });

      const full = await a.admin.browser.post(BASE, soInput(a, so, '1'));
      expect(fieldsOf(full)).toEqual([
        expect.objectContaining({ path: 'salesOrderId', code: 'not_deliverable' }),
      ]);
    });

    it('a draft holds its quantity: of 1000 with 100 on a challan, the next takes at most 900', async () => {
      const so = await confirmedSo(a, '1000');
      const steelLeft = async (exceptChallanId?: string) => {
        const query = exceptChallanId === undefined ? '' : `?exceptChallanId=${exceptChallanId}`;
        const response = await a.admin.browser.get(`/api/sales/orders/${so.id}/pending${query}`);
        expectStatus(response, 200);
        const { lines } = salesOrderPendingSchema.parse(response.json());
        return lines.find((line) => line.salesOrderLineId === so.lineIds[0])?.pendingQty;
      };
      const draft = await createDc(a, soInput(a, so, '100'));
      expect(await steelLeft()).toBe('900.000');
      expect(await steelLeft(draft.id)).toBe('1000.000');
      // The order page shows the same 900, and where the other 100 is.
      const page = await a.admin.browser.get(`/api/sales/orders/${so.id}`);
      expect(salesOrderSchema.parse(page.json()).lines[0]).toMatchObject({
        qty: '1000.000',
        deliveredQty: '0.000',
        onDraftQty: '100.000',
        pendingQty: '900.000',
      });

      expect(fieldsOf(await a.admin.browser.post(BASE, soInput(a, so, '901')))).toEqual([
        {
          path: 'lines.0.qty',
          code: 'over_delivery',
          message: `Only 900 KG is left on sales order ${so.number}: 100 KG is already on other draft delivery challans.`,
        },
      ]);
      const rest = await createDc(a, soInput(a, so, '900'));
      expect(await steelLeft()).toBeUndefined();

      // A draft's own quantity is not counted against itself, the other draft's is.
      expect((await patch(a.admin, draft.id, soInput(a, so, '50'))).statusCode).toBe(200);
      expect((await patch(a.admin, draft.id, soInput(a, so, '100'))).statusCode).toBe(200);
      expect((await patch(a.admin, draft.id, soInput(a, so, '101'))).statusCode).toBe(400);

      // Posted: still 900 at most, now as delivered. Deleting the other draft frees its quantity.
      await postDc(a, draft.id);
      expect(await steelLeft()).toBeUndefined();
      const removed = await a.admin.browser.request({
        method: 'DELETE',
        url: `${BASE}/${rest.id}`,
      });
      expect(removed.statusCode).toBeLessThan(300);
      expect(await steelLeft()).toBe('900.000');
      expect(fieldsOf(await a.admin.browser.post(BASE, soInput(a, so, '901')))).toEqual([
        expect.objectContaining({ path: 'lines.0.qty', code: 'over_delivery' }),
      ]);
    });

    it('drafts saved at the same moment cannot take the same goods', async () => {
      const so = await confirmedSo(a);
      const saves = await Promise.all(
        [0, 1, 2].map(() => a.admin.browser.post(BASE, soInput(a, so, '6'))),
      );
      expect(saves.map((r) => r.statusCode).sort()).toEqual([201, 400, 400]);
    });

    it('re-checks the pending qty under lock when posting (drafts over the order in old data)', async () => {
      const so = await confirmedSo(a);
      const one = await createDc(a, soInput(a, so, '3'));
      const two = await createDc(a, soInput(a, so, '3'));
      await setDraftQty([one, two], '6');
      await postDc(a, one.id);
      const response = await a.admin.browser.post(`${BASE}/${two.id}/post`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response)).toMatchObject({
        code: 'not_allowed',
        message: `Only 4 KG of Steel Rod is still pending on ${so.number}. Lower the quantity on this delivery challan.`,
        details: {
          lines: [
            { path: 'lines.0.qty', itemCode: 'STEEL', pendingQty: '4.000', requestedQty: '6.000' },
          ],
        },
      });
      expect(await stored(two.id)).toMatchObject({ status: 'DRAFT', number: null });
      expect(await ledgerOf(two.id)).toHaveLength(0);
      expect((await salesOrderState(tdb.db, so.id)).delivered[0]).toBe('6.000');
    });

    it('three challans posting at the same moment against one SO: only one wins', async () => {
      const co = await stockedCompany('DC Race Co');
      const so = await confirmedSo(co);
      const drafts = await Promise.all([0, 1, 2].map(() => createDc(co, soInput(co, so, '3'))));
      await setDraftQty(drafts, '6');
      const results = await Promise.all(
        drafts.map((draft) => co.admin.browser.post(`${BASE}/${draft.id}/post`)),
      );
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'PARTLY_DELIVERED',
        delivered: ['6.000', '0.000'],
      });
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('94.000');
      const numbers = (await Promise.all(drafts.map((d) => stored(d.id)))).map((r) => r?.number);
      expect(numbers.filter((n) => n !== null)).toEqual(['DCH-1226-0000']);
    });
  });

  // ---------- cancel ----------

  describe('cancel', () => {
    it('brings the stock back and lowers the SO delivered qty (status back to CONFIRMED)', async () => {
      const co = await stockedCompany('DC Cancel Co');
      const so = await confirmedSo(co);
      const dc = await postDc(co, (await createDc(co, soInput(co, so, '10', '4'))).id);
      expect((await salesOrderState(tdb.db, so.id)).status).toBe('DELIVERED');
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('90.000');

      const response = await co.admin.browser.post(`${BASE}/${dc.id}/cancel`);
      expect(response.statusCode).toBe(200);
      const cancelled = deliveryChallanSchema.parse(response.json());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: dc.number });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('100.000');
      expect(await onHand(tdb.db, co, co.bolt.id, co.warehouse.id)).toBe('50.000');
      // Append-only ledger: the reversal rows sit next to the original ones.
      const ledger = await ledgerOf(dc.id);
      expect(ledger).toHaveLength(4);
      expect(ledger.filter((row) => row.qtyIn !== '0.000')).toHaveLength(2);
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'CONFIRMED',
        delivered: ['0.000', '0.000'],
      });
      const [audit] = await audits('sales.deliveryChallan.cancel', dc.id);
      expect(audit?.changes).toMatchObject({
        status: { from: 'POSTED', to: 'CANCELLED' },
        salesOrder: { id: so.id, status: { from: 'DELIVERED', to: 'CONFIRMED' } },
      });

      const twice = await co.admin.browser.post(`${BASE}/${dc.id}/cancel`);
      expect(errorOf(twice).message).toBe('This delivery challan is already cancelled.');
    });

    it('one of two challans cancelled: SO goes back to PARTLY_DELIVERED', async () => {
      const so = await confirmedSo(a);
      await postDc(a, (await createDc(a, soInput(a, so, '5'))).id);
      const second = await postDc(a, (await createDc(a, soInput(a, so, '5', '4'))).id);
      expect((await salesOrderState(tdb.db, so.id)).status).toBe('DELIVERED');
      expectStatus(await a.admin.browser.post(`${BASE}/${second.id}/cancel`), 200);
      expect(await salesOrderState(tdb.db, so.id)).toEqual({
        status: 'PARTLY_DELIVERED',
        delivered: ['5.000', '0.000'],
      });
    });

    it('is refused while a sales return or a sales invoice refers to the challan', async () => {
      const dc = await postDc(a, (await createDc(a, freeInput(a))).id);
      const who = { companyId: a.companyId, createdBy: a.userId, updatedBy: a.userId };
      const [ret] = await tdb.db
        .insert(salesReturns)
        .values({
          ...who,
          documentDate: '2026-12-07',
          customerId: a.customerMh.id,
          deliveryChallanId: dc.id,
          warehouseId: a.warehouse.id,
        })
        .returning({ id: salesReturns.id });
      const blockedByReturn = await a.admin.browser.post(`${BASE}/${dc.id}/cancel`);
      expect(blockedByReturn.statusCode).toBe(409);
      expect(errorOf(blockedByReturn)).toMatchObject({
        code: 'not_allowed',
        message:
          "A draft sales return refers to this delivery challan, so it can't be cancelled. Delete that draft first.",
        details: { referrer: 'salesReturn', number: null },
      });
      await tdb.db
        .update(salesReturns)
        .set({ status: 'CANCELLED' })
        .where(eq(salesReturns.id, ret?.id ?? ''));

      const [invoice] = await tdb.db
        .insert(salesInvoices)
        .values({
          ...who,
          number: 'INV-1226-0000',
          status: 'POSTED',
          documentDate: '2026-12-07',
          customerId: a.customerMh.id,
          taxMode: 'INTRA',
        })
        .returning({ id: salesInvoices.id });
      await tdb.db.insert(salesInvoiceDeliveryChallans).values({
        companyId: a.companyId,
        salesInvoiceId: invoice?.id ?? '',
        deliveryChallanId: dc.id,
      });
      const blockedByInvoice = await a.admin.browser.post(`${BASE}/${dc.id}/cancel`);
      expect(blockedByInvoice.statusCode).toBe(409);
      expect(errorOf(blockedByInvoice).message).toBe(
        "Sales invoice INV-1226-0000 refers to this delivery challan, so it can't be cancelled. Cancel it first.",
      );
      expect((await stored(dc.id))?.status).toBe('POSTED');
      expect(await ledgerOf(dc.id)).toHaveLength(2);

      await tdb.db
        .update(salesInvoices)
        .set({ status: 'CANCELLED' })
        .where(eq(salesInvoices.id, invoice?.id ?? ''));
      expectStatus(await a.admin.browser.post(`${BASE}/${dc.id}/cancel`), 200);
    });

    it('a draft is deleted, not cancelled', async () => {
      const draft = await createDc(a, freeInput(a));
      const response = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(errorOf(response).message).toBe(
        'This delivery challan is a draft. Delete it instead of cancelling.',
      );
    });
  });

  // ---------- returnable, list, export ----------

  describe('returnable lines', () => {
    it('lists qty − returned per line of a posted challan; none for a draft', async () => {
      const draft = await createDc(a, freeInput(a));
      const none = deliveryChallanReturnableSchema.parse(
        (await a.admin.browser.get(`${BASE}/${draft.id}/returnable`)).json(),
      );
      expect(none.lines).toEqual([]);

      const posted = await postDc(a, draft.id);
      const [steelLine, boltLine] = posted.lines;
      await tdb.db
        .update(deliveryChallanLines)
        .set({ returnedQty: '3' })
        .where(eq(deliveryChallanLines.id, boltLine?.id ?? ''));
      await tdb.db
        .update(deliveryChallanLines)
        .set({ returnedQty: '1' })
        .where(eq(deliveryChallanLines.id, steelLine?.id ?? ''));
      const returnable = deliveryChallanReturnableSchema.parse(
        (await a.admin.browser.get(`${BASE}/${posted.id}/returnable`)).json(),
      );
      expect(returnable.deliveryChallan).toMatchObject({ id: posted.id, status: 'POSTED' });
      expect(returnable.lines).toEqual([
        {
          deliveryChallanLineId: steelLine?.id,
          item: steelLine?.item,
          bin: steelLine?.bin,
          returnableQty: '1.500',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
        },
      ]);
    });
  });

  describe('list and export', () => {
    it('filters by status, customer, SO and dates; searches number and customer name', async () => {
      const co = await stockedCompany('DC List Co');
      const so = await confirmedSo(co);
      const free = await createDc(co, freeInput(co, { documentDate: '2026-10-01' }));
      const onSo = await postDc(co, (await createDc(co, soInput(co, so, '1'))).id);
      const list = async (query: string) =>
        deliveryChallanListResponseSchema
          .parse((await co.admin.browser.get(`${BASE}?${query}`)).json())
          .items.map((row) => row.id);

      expect(await list('sort=documentDate')).toEqual([free.id, onSo.id]);
      expect(await list('status=POSTED')).toEqual([onSo.id]);
      expect(await list(`salesOrderId=${so.id}`)).toEqual([onSo.id]);
      expect(await list(`customerId=${co.customerGj.id}`)).toEqual([]);
      expect(await list('dateTo=2026-10-31')).toEqual([free.id]);
      expect(await list('q=pune')).toEqual([free.id, onSo.id]);
      expect(await list(`q=${encodeURIComponent(onSo.number ?? '')}`)).toEqual([onSo.id]);
    });

    it('exports Excel and audits it', async () => {
      const co = await stockedCompany('DC Export Co');
      const dc = await postDc(co, (await createDc(co, freeInput(co))).id);
      const response = await co.admin.browser.get(`${BASE}/export`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/delivery-challans-.*\.xlsx/);
      expect(await readXlsxRows(response.rawPayload)).toEqual([
        [
          'Number',
          'Date',
          'Customer code',
          'Customer',
          'Sales order',
          'Warehouse',
          'Vehicle no.',
          'Transporter',
          'Status',
        ],
        [
          dc.number ?? '',
          '2026-12-06',
          'CUS-MH',
          'Pune Engineering',
          '',
          'Main Store',
          'MH12AB1234',
          'Speed Logistics',
          'Posted',
        ],
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'sales.deliveryChallan.export'),
            eq(auditLog.companyId, co.companyId),
          ),
        );
      expect(audit?.changes).toMatchObject({ rows: 1 });
    });
  });

  // ---------- isolation and permissions ----------

  describe('isolation and permissions', () => {
    it("another company's challan is not found; its SO and warehouse can't be used", async () => {
      const dc = await createDc(a, freeInput(a));
      for (const response of [
        await b.admin.browser.get(`${BASE}/${dc.id}`),
        await b.admin.browser.get(`${BASE}/${dc.id}/returnable`),
        await patch(b.admin, dc.id, freeInput(b)),
        await remove(b.admin, dc.id),
        await b.admin.browser.post(`${BASE}/${dc.id}/post`),
        await b.admin.browser.post(`${BASE}/${dc.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const listOfB = deliveryChallanListResponseSchema.parse(
        (await b.admin.browser.get(BASE)).json(),
      );
      expect(listOfB.items.map((row) => row.id)).not.toContain(dc.id);

      const soOfA = await confirmedSo(a);
      const response = await b.admin.browser.post(BASE, {
        ...freeInput(b),
        warehouseId: a.warehouse.id,
        salesOrderId: soOfA.id,
      });
      expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual(
        expect.arrayContaining([
          ['warehouseId', 'reference_not_found'],
          ['salesOrderId', 'reference_not_found'],
        ]),
      );
      expect((await stored(dc.id))?.status).toBe('DRAFT');
    });

    it('checks the permission of every action', async () => {
      const draft = await createDc(a, freeInput(a));
      const posted = await postDc(a, (await createDc(a, freeInput(a))).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff Dispatcher');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'Challan viewer',
          permissions: ['sales.deliveryChallan.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'Challan viewer', 'Challan Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${posted.id}/returnable`)).statusCode).toBe(200);
      const denied = [
        await viewer.browser.post(BASE, freeInput(a)),
        await patch(viewer, draft.id, freeInput(a)),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${posted.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
      ];
      expect(denied.map((response) => response.statusCode)).toEqual([403, 403, 403, 403, 403, 403]);
      expect((await stored(draft.id))?.status).toBe('DRAFT');
      expect((await stored(posted.id))?.status).toBe('POSTED');
    });
  });
});

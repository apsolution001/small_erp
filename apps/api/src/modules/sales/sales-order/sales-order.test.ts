/**
 * Sales orders: draft CRUD with server-computed GST (INTRA vs INTER by the customer's BILLING
 * state, the client's amounts ignored), reference rules, the quotation link (SENT, same customer,
 * quotation lines of that quotation with the same item; re-checked at post), the life cycle (post
 * assigns SOR-MMYY-NNNN from the document date, posted is never edited), deliveries made through
 * `deliverOnSalesOrder` (PARTLY_DELIVERED / DELIVERED, pending lines, cancel refused after a
 * delivery), no stock movement, list filters, Excel export, audit, isolation and permissions.
 */
import {
  quotationSchema,
  salesOrderListResponseSchema,
  salesOrderPendingSchema,
  salesOrderSchema,
  type Quotation,
  type SalesOrder,
  type SalesOrderInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, quotations, salesOrders, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  deliverOnSalesOrder,
  undeliverOnSalesOrder,
  type ChallanDeliveryLine,
} from '../sales-common/sales-order-delivery.js';
import {
  addSalesItem,
  deactivateMaster,
  errorOf,
  expectStatus,
  fieldsOf,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

const BASE = '/api/sales/orders';
const QUOTATIONS = '/api/sales/quotations';

describe.skipIf(testDatabaseUrl() === null)('sales orders (needs the test database)', () => {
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
    a = await setUpSalesCompany(app, tdb.db, 'SO Company A');
    b = await setUpSalesCompany(app, tdb.db, 'SO Company B');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function orderInput(co: SalesCompany, overrides: Partial<SalesOrderInput> = {}) {
    return {
      customerId: co.customerMh.id,
      documentDate: '2026-12-05',
      customerPoNo: 'PE/PO/4411',
      customerPoDate: '2026-12-03',
      expectedDeliveryDate: '2026-12-20',
      paymentTermId: co.paymentTermId,
      notes: 'Deliver to gate 2',
      lines: [
        { itemId: co.steel.id, qty: '10', rate: '150', discountPct: '5', gstRate: 18 },
        { itemId: co.bolt.id, qty: '4', rate: '12.5', discountPct: '0', gstRate: 12 },
      ],
      ...overrides,
    } satisfies SalesOrderInput;
  }

  async function createOrder(co: SalesCompany, body: object = orderInput(co)) {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return salesOrderSchema.parse(response.json());
  }

  async function postOrder(co: SalesCompany, id: string): Promise<SalesOrder> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return salesOrderSchema.parse(response.json());
  }

  async function getOrder(co: SalesCompany, id: string): Promise<SalesOrder> {
    const response = await co.admin.browser.get(`${BASE}/${id}`);
    expectStatus(response, 200);
    return salesOrderSchema.parse(response.json());
  }

  /** A quotation of `customerId` (default: the MH customer), SENT unless `send` is false. */
  async function quotation(
    co: SalesCompany,
    options: { customerId?: string; send?: boolean } = {},
  ): Promise<Quotation> {
    const created = await co.admin.browser.post(QUOTATIONS, {
      customerId: options.customerId ?? co.customerMh.id,
      documentDate: '2026-12-01',
      lines: [
        { itemId: co.steel.id, qty: '10', rate: '150', discountPct: '5', gstRate: 18 },
        { itemId: co.bolt.id, qty: '4', rate: '12.5', discountPct: '0', gstRate: 12 },
      ],
    });
    expectStatus(created, 201);
    const draft = quotationSchema.parse(created.json());
    if (options.send === false) return draft;
    const sent = await co.admin.browser.post(`${QUOTATIONS}/${draft.id}/post`);
    expectStatus(sent, 200);
    return quotationSchema.parse(sent.json());
  }

  /** Order lines taken from the quotation's lines (what "Create from quotation" sends). */
  function linesFrom(q: Quotation) {
    return q.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
      quotationLineId: line.id,
    }));
  }

  /**
   * What a posted delivery challan does to the order (called by the challan service). `qtys` is
   * one entry per order line; '0' means the challan has no line for it, as a real challan line
   * is always above 0.
   */
  function challanLines(order: SalesOrder, qtys: readonly string[]): ChallanDeliveryLine[] {
    return qtys.flatMap((qty, index) => {
      const line = order.lines[index];
      if (!line) throw new Error(`Order has no line ${String(index)}`);
      if (Number(qty) === 0) return [];
      return [
        {
          path: `lines.${String(index)}`,
          salesOrderLineId: line.id,
          itemId: line.item.id,
          itemCode: line.item.code,
          itemName: line.item.name,
          uomCode: line.item.uomCode,
          qty,
        },
      ];
    });
  }

  function deliver(co: SalesCompany, order: SalesOrder, qtys: readonly string[]) {
    return withTenant(tdb.db, co.companyId, (t) =>
      deliverOnSalesOrder(t, {
        salesOrderId: order.id,
        customerId: order.customer.id,
        lines: challanLines(order, qtys),
        userId: co.userId,
      }),
    );
  }

  function undeliver(co: SalesCompany, order: SalesOrder, qtys: readonly string[]) {
    return withTenant(tdb.db, co.companyId, (t) =>
      undeliverOnSalesOrder(t, {
        salesOrderId: order.id,
        lines: challanLines(order, qtys),
        userId: co.userId,
      }),
    );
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

  describe('draft and GST', () => {
    it('creates a draft with amounts computed on the server (INTRA: CGST + SGST)', async () => {
      const order = await createOrder(a, {
        ...orderInput(a),
        // Amounts sent by the browser are never read.
        lines: orderInput(a).lines.map((line) => ({ ...line, taxableAmount: '1', lineTotal: '1' })),
      });
      expect(order).toMatchObject({
        status: 'DRAFT',
        number: null,
        postedAt: null,
        cancelledAt: null,
        documentDate: '2026-12-05',
        customerPoNo: 'PE/PO/4411',
        customerPoDate: '2026-12-03',
        expectedDeliveryDate: '2026-12-20',
        notes: 'Deliver to gate 2',
        customer: {
          id: a.customerMh.id,
          code: 'CUS-MH',
          name: 'Pune Engineering',
          stateCode: '27',
        },
        quotation: null,
        paymentTerm: { id: a.paymentTermId, name: 'Net 30' },
        taxMode: 'INTRA',
        taxableTotal: '1475.00',
        cgstTotal: '131.25',
        sgstTotal: '131.25',
        igstTotal: '0.00',
        grandTotal: '1737.50',
      });
      expect(order.lines[0]).toEqual({
        id: expect.any(String) as string,
        lineNo: 1,
        item: { id: a.steel.id, code: 'STEEL', name: 'Steel Rod', uomCode: 'KG', uomDecimals: 3 },
        qty: '10.000',
        enteredQty: '10.000',
        enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
        uomFactor: '1.000',
        deliveredQty: '0.000',
        onDraftQty: '0.000',
        pendingQty: '10.000',
        quotationLineId: null,
        rate: '150.00',
        discountPct: '5.00',
        gstRate: 18,
        taxableAmount: '1425.00',
        cgstAmount: '128.25',
        sgstAmount: '128.25',
        igstAmount: '0.00',
        lineTotal: '1681.50',
      });
      expect(await getOrder(a, order.id)).toEqual(order);
      const [audit] = await audits('sales.order.create', order.id);
      expect(audit).toMatchObject({
        userId: a.userId,
        companyId: a.companyId,
        entityType: 'salesOrder',
        changes: { customerId: { to: a.customerMh.id }, grandTotal: { to: '1737.50' } },
      });
    });

    it('uses IGST for a customer billed in another state (INTER)', async () => {
      const order = await createOrder(a, orderInput(a, { customerId: a.customerGj.id }));
      expect(order).toMatchObject({
        taxMode: 'INTER',
        customer: { stateCode: '24' },
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '262.50',
        grandTotal: '1737.50',
      });
      expect(order.lines.map((line) => line.igstAmount)).toEqual(['256.50', '6.00']);
    });

    it('validates the body: customer, dates, customer PO number length, lines', async () => {
      const response = await a.admin.browser.post(BASE, {
        customerId: 'x',
        documentDate: '2026-02-30',
        customerPoNo: 'P'.repeat(61),
        customerPoDate: 'yesterday',
        expectedDeliveryDate: 'soon',
        quotationId: 'nope',
        lines: [{ itemId: a.steel.id, qty: '0', rate: '1', gstRate: 7, quotationLineId: 'x' }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'customerId',
          'documentDate',
          'customerPoNo',
          'customerPoDate',
          'expectedDeliveryDate',
          'quotationId',
          'lines.0.qty',
          'lines.0.gstRate',
          'lines.0.quotationLineId',
        ]),
      );
      const ok = await createOrder(a, orderInput(a, { customerPoNo: 'P'.repeat(60) }));
      expect(ok.customerPoNo).toHaveLength(60);
      const blank = await createOrder(
        a,
        orderInput(a, { customerPoNo: '  ', customerPoDate: '', expectedDeliveryDate: '' }),
      );
      expect(blank).toMatchObject({
        customerPoNo: null,
        customerPoDate: null,
        expectedDeliveryDate: null,
      });
    });

    it('refuses inactive, unknown and other-company references and unit decimals at once', async () => {
      const old = await addSalesItem(a, 'SO-OLD', a.steel);
      await deactivateMaster(a, 'items', old.id);
      const response = await a.admin.browser.post(
        BASE,
        orderInput(a, {
          customerId: b.customerMh.id,
          paymentTermId: b.paymentTermId,
          lines: [
            { itemId: old.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: b.steel.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 12 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'customerId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'paymentTermId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_inactive' }),
          expect.objectContaining({ path: 'lines.1.itemId', code: 'reference_not_found' }),
          { path: 'lines.2.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
        ]),
      );
    });
  });

  describe('quotation link', () => {
    it('creates an order from a sent quotation of the same customer, line by line', async () => {
      const q = await quotation(a);
      const order = await createOrder(a, orderInput(a, { quotationId: q.id, lines: linesFrom(q) }));
      expect(order.quotation).toEqual({ id: q.id, number: q.number });
      expect(order.lines.map((line) => line.quotationLineId)).toEqual(q.lines.map((l) => l.id));
      expect(order.grandTotal).toBe(q.grandTotal);
      // A line not on the quotation may be added (another quotation: one quotation, one order).
      const q2 = await quotation(a);
      const extra = await createOrder(
        a,
        orderInput(a, {
          quotationId: q2.id,
          lines: [
            ...linesFrom(q2),
            { itemId: a.bolt.id, qty: '1', rate: '10', discountPct: '0', gstRate: 12 },
          ],
        }),
      );
      expect(extra.lines.map((line) => line.quotationLineId)).toEqual([
        q2.lines[0]?.id,
        q2.lines[1]?.id,
        null,
      ]);
      const listed = salesOrderListResponseSchema.parse(
        (await a.admin.browser.get(`${BASE}?quotationId=${q.id}&sort=grandTotal`)).json(),
      );
      expect(listed.items.map((row) => row.id)).toEqual([order.id]);
    });

    it('refuses a draft, cancelled, other-customer or other-company quotation', async () => {
      const draft = await quotation(a, { send: false });
      const cancelled = await quotation(a);
      expectStatus(await a.admin.browser.post(`${QUOTATIONS}/${cancelled.id}/cancel`), 200);
      const otherCustomer = await quotation(a, { customerId: a.customerGj.id });
      const otherCompany = await quotation(b);

      const codeOf = async (quotationId: string) => {
        const response = await a.admin.browser.post(BASE, orderInput(a, { quotationId }));
        expect(response.statusCode).toBe(400);
        return fieldsOf(response);
      };
      expect(await codeOf(draft.id)).toEqual([
        expect.objectContaining({ path: 'quotationId', code: 'reference_not_found' }),
      ]);
      expect(await codeOf(otherCompany.id)).toEqual([
        expect.objectContaining({ path: 'quotationId', code: 'reference_not_found' }),
      ]);
      expect(await codeOf(cancelled.id)).toEqual([
        {
          path: 'quotationId',
          code: 'quotation_not_sent',
          message: `Quotation ${cancelled.number ?? ''} is cancelled. Only a sent quotation can become a sales order.`,
        },
      ]);
      expect(await codeOf(otherCustomer.id)).toEqual([
        {
          path: 'quotationId',
          code: 'customer_mismatch',
          message: `Quotation ${otherCustomer.number ?? ''} is for Surat Traders. Choose a quotation of this customer.`,
        },
      ]);
    });

    it('checks each quotation line: on that quotation, same item, needs the quotation', async () => {
      const q = await quotation(a);
      const other = await quotation(a);
      const [steelLine, boltLine] = linesFrom(q);
      if (!steelLine || !boltLine) throw new Error('quotation lines missing');
      const response = await a.admin.browser.post(
        BASE,
        orderInput(a, {
          quotationId: q.id,
          lines: [
            { ...steelLine, quotationLineId: other.lines[0]?.id ?? null },
            { ...boltLine, itemId: a.steel.id, gstRate: 18 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.0.quotationLineId', code: 'reference_not_found' }),
        {
          path: 'lines.1.itemId',
          code: 'item_mismatch',
          message: 'The quotation line is for BOLT. Use the same item.',
        },
      ]);
      const noQuotation = await a.admin.browser.post(
        BASE,
        orderInput(a, { quotationId: null, lines: [steelLine] }),
      );
      expect(fieldsOf(noQuotation)).toEqual([
        expect.objectContaining({ path: 'lines.0.quotationLineId', code: 'quotation_required' }),
      ]);
    });

    // The API no longer cancels a quotation with a draft order (quotation-cancel.test.ts); one that
    // was cancelled before that rule is still refused.
    it('refuses to post when the quotation was cancelled after the draft was saved', async () => {
      const q = await quotation(a);
      const order = await createOrder(a, orderInput(a, { quotationId: q.id, lines: linesFrom(q) }));
      await tdb.db
        .update(quotations)
        .set({ status: 'CANCELLED', cancelledAt: new Date() })
        .where(eq(quotations.id, q.id));
      const response = await a.admin.browser.post(`${BASE}/${order.id}/post`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response)).toMatchObject({
        code: 'not_allowed',
        message: `Quotation ${q.number ?? ''} is cancelled. Only a sent quotation can become a sales order. Edit the draft and remove the quotation, or choose another one.`,
      });
      expect((await getOrder(a, order.id)).status).toBe('DRAFT');
      // Removing the quotation (and its line links) lets it post.
      expectStatus(await patch(a.admin, order.id, orderInput(a)), 200);
      expect((await postOrder(a, order.id)).status).toBe('CONFIRMED');
    });
  });

  describe('edit and delete (draft only)', () => {
    it('updates a draft with the full input, recomputes amounts and audits the change', async () => {
      const order = await createOrder(a);
      const response = await patch(
        a.admin,
        order.id,
        orderInput(a, {
          customerId: a.customerGj.id,
          paymentTermId: null,
          customerPoNo: '',
          lines: [{ itemId: a.steel.id, qty: '4', rate: '50', discountPct: '0', gstRate: 5 }],
        }),
      );
      expect(response.statusCode).toBe(200);
      const updated = salesOrderSchema.parse(response.json());
      expect(updated).toMatchObject({
        customer: { id: a.customerGj.id },
        paymentTerm: null,
        customerPoNo: null,
        taxMode: 'INTER',
        taxableTotal: '200.00',
        igstTotal: '10.00',
        grandTotal: '210.00',
      });
      expect(updated.lines).toHaveLength(1);
      const [audit] = await audits('sales.order.update', order.id);
      expect(audit?.changes).toMatchObject({
        customerId: { from: a.customerMh.id, to: a.customerGj.id },
        grandTotal: { from: '1737.50', to: '210.00' },
      });
    });

    it('writes nothing for an unchanged save', async () => {
      const order = await createOrder(a);
      const same = await patch(a.admin, order.id, orderInput(a));
      expect(same.json()).toEqual(order);
      expect(await audits('sales.order.update', order.id)).toHaveLength(0);
    });

    it('deletes a draft (204, audited); a confirmed order cannot be edited or deleted', async () => {
      const draft = await createOrder(a);
      expect((await remove(a.admin, draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('sales.order.delete', draft.id)).toHaveLength(1);

      const confirmed = await postOrder(a, (await createOrder(a)).id);
      const edit = await patch(a.admin, confirmed.id, orderInput(a));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit).message).toBe(
        "This sales order is posted, so it can't be changed. Cancel it instead.",
      );
      expect((await remove(a.admin, confirmed.id)).statusCode).toBe(409);
    });
  });

  describe('post, deliveries and cancel', () => {
    it('posts: DRAFT → CONFIRMED with the SOR number from the document date', async () => {
      const first = await postOrder(
        a,
        (await createOrder(a, orderInput(a, { documentDate: '2025-03-31' }))).id,
      );
      const second = await postOrder(
        a,
        (await createOrder(a, orderInput(a, { documentDate: '2025-03-01' }))).id,
      );
      const april = await postOrder(
        a,
        (await createOrder(a, orderInput(a, { documentDate: '2025-04-02' }))).id,
      );
      expect([first.number, second.number, april.number]).toEqual([
        'SOR-0325-0000',
        'SOR-0325-0001',
        'SOR-0425-0000',
      ]);
      expect(first.status).toBe('CONFIRMED');
      expect(first.postedAt).not.toBeNull();
      const [audit] = await audits('sales.order.post', first.id);
      expect(audit?.changes).toEqual({
        number: { to: 'SOR-0325-0000' },
        status: { from: 'DRAFT', to: 'CONFIRMED' },
      });
      const again = await a.admin.browser.post(`${BASE}/${first.id}/post`);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).message).toBe('This sales order is already posted.');
      // Company B's series is its own.
      const bFirst = await postOrder(
        b,
        (await createOrder(b, orderInput(b, { documentDate: '2025-03-10' }))).id,
      );
      expect(bFirst.number).toBe('SOR-0325-0000');
    });

    it('never moves stock', async () => {
      const order = await postOrder(a, (await createOrder(a)).id);
      const rows = await tdb.db
        .select()
        .from(stockLedger)
        .where(eq(stockLedger.documentId, order.id));
      expect(rows).toEqual([]);
    });

    it('pending: lines still to deliver; partly → PARTLY_DELIVERED, all → DELIVERED', async () => {
      const draft = await createOrder(a);
      const draftPending = salesOrderPendingSchema.parse(
        (await a.admin.browser.get(`${BASE}/${draft.id}/pending`)).json(),
      );
      expect(draftPending.lines).toEqual([]);

      const order = await postOrder(a, draft.id);
      const pendingOf = async () =>
        salesOrderPendingSchema.parse(
          (await a.admin.browser.get(`${BASE}/${order.id}/pending`)).json(),
        );
      expect((await pendingOf()).lines).toEqual([
        {
          salesOrderLineId: order.lines[0]?.id,
          item: order.lines[0]?.item,
          pendingQty: '10.000',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
          rate: '150.00',
          discountPct: '5.00',
          gstRate: 18,
        },
        {
          salesOrderLineId: order.lines[1]?.id,
          item: order.lines[1]?.item,
          pendingQty: '4.000',
          enteredUom: { id: a.bolt.uom.id, code: 'NOS', decimals: 0 },
          uomFactor: '1.000',
          rate: '12.50',
          discountPct: '0.00',
          gstRate: 12,
        },
      ]);

      await deliver(a, order, ['6', '4']);
      const partly = await getOrder(a, order.id);
      expect(partly.status).toBe('PARTLY_DELIVERED');
      expect(partly.lines.map((l) => [l.deliveredQty, l.pendingQty])).toEqual([
        ['6.000', '4.000'],
        ['4.000', '0.000'],
      ]);
      const pending = await pendingOf();
      expect(pending.salesOrder).toMatchObject({ id: order.id, status: 'PARTLY_DELIVERED' });
      expect(pending.lines).toEqual([
        {
          salesOrderLineId: order.lines[0]?.id,
          item: order.lines[0]?.item,
          pendingQty: '4.000',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
          rate: '150.00',
          discountPct: '5.00',
          gstRate: 18,
        },
      ]);

      await deliver(a, order, ['4', '0']);
      expect((await getOrder(a, order.id)).status).toBe('DELIVERED');
      expect((await pendingOf()).lines).toEqual([]);
    });

    it('cancel is refused once anything was delivered; allowed again after the undelivery', async () => {
      const order = await postOrder(a, (await createOrder(a)).id);
      await deliver(a, order, ['1', '0']);
      const refused = await a.admin.browser.post(`${BASE}/${order.id}/cancel`);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused)).toMatchObject({
        code: 'not_allowed',
        message: `Goods were already delivered against ${order.number ?? ''}, so it can't be cancelled. Cancel those delivery challans first.`,
      });
      expect((await getOrder(a, order.id)).status).toBe('PARTLY_DELIVERED');

      await undeliver(a, order, ['1', '0']);
      expect((await getOrder(a, order.id)).status).toBe('CONFIRMED');
      const response = await a.admin.browser.post(`${BASE}/${order.id}/cancel`);
      expect(response.statusCode).toBe(200);
      const cancelled = salesOrderSchema.parse(response.json());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: order.number });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(await audits('sales.order.cancel', order.id)).toHaveLength(1);

      const twice = await a.admin.browser.post(`${BASE}/${order.id}/cancel`);
      expect(errorOf(twice).message).toBe('This sales order is already cancelled.');
      const pending = salesOrderPendingSchema.parse(
        (await a.admin.browser.get(`${BASE}/${order.id}/pending`)).json(),
      );
      expect(pending.lines).toEqual([]);
    });

    it('a draft is deleted, not cancelled', async () => {
      const draft = await createOrder(a);
      const response = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).message).toBe(
        'This sales order is a draft. Delete it instead of cancelling.',
      );
    });
  });

  describe('list and export', () => {
    it('filters by status, customer and dates, searches number and customer name', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'SO List Co');
      const one = await createOrder(co, orderInput(co, { documentDate: '2026-01-10' }));
      const two = await postOrder(
        co,
        (
          await createOrder(
            co,
            orderInput(co, { customerId: co.customerGj.id, documentDate: '2026-02-10' }),
          )
        ).id,
      );
      const list = async (query: string) =>
        salesOrderListResponseSchema
          .parse((await co.admin.browser.get(`${BASE}?${query}`)).json())
          .items.map((row) => row.id);

      expect(await list('sort=documentDate')).toEqual([one.id, two.id]);
      expect(await list('sort=documentDate&dir=desc')).toEqual([two.id, one.id]);
      expect(await list('status=CONFIRMED')).toEqual([two.id]);
      expect(await list(`customerId=${co.customerMh.id}`)).toEqual([one.id]);
      expect(await list('dateFrom=2026-02-01&dateTo=2026-02-28')).toEqual([two.id]);
      expect(await list('q=surat')).toEqual([two.id]);
      expect(await list(`q=${encodeURIComponent(two.number ?? '')}`)).toEqual([two.id]);
      const page = salesOrderListResponseSchema.parse(
        (await co.admin.browser.get(`${BASE}?pageSize=1&q=pune`)).json(),
      );
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 1 });
      expect(page.items[0]).not.toHaveProperty('lines');
      expect((await co.admin.browser.get(`${BASE}?status=SENT`)).statusCode).toBe(400);
    });

    it('exports the filtered rows as Excel and audits the export', async () => {
      const co = await setUpSalesCompany(app, tdb.db, 'SO Export Co');
      const confirmed = await postOrder(co, (await createOrder(co)).id);
      const response = await co.admin.browser.get(`${BASE}/export?status=CONFIRMED`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/sales-orders-.*\.xlsx/);
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'Customer code',
        'Customer',
        'Status',
        'Quotation',
        'Customer PO no.',
        'Customer PO date',
        'Expected delivery',
        'Payment term',
        'GST',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Total',
      ]);
      expect(rows).toHaveLength(2);
      expect(rows[1]?.slice(0, 10)).toEqual([
        confirmed.number ?? '',
        '2026-12-05',
        'CUS-MH',
        'Pune Engineering',
        'Confirmed',
        '',
        'PE/PO/4411',
        '2026-12-03',
        '2026-12-20',
        'Net 30',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'sales.order.export'), eq(auditLog.companyId, co.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1, filters: { status: 'CONFIRMED' } });
    });
  });

  describe('isolation and permissions', () => {
    it("another company's order is not found, for every action", async () => {
      const order = await createOrder(a);
      const confirmed = await postOrder(a, (await createOrder(a)).id);
      for (const response of [
        await b.admin.browser.get(`${BASE}/${order.id}`),
        await b.admin.browser.get(`${BASE}/${confirmed.id}/pending`),
        await patch(b.admin, order.id, orderInput(b)),
        await remove(b.admin, order.id),
        await b.admin.browser.post(`${BASE}/${order.id}/post`),
        await b.admin.browser.post(`${BASE}/${confirmed.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const listB = salesOrderListResponseSchema.parse((await b.admin.browser.get(BASE)).json());
      expect(listB.items.map((row) => row.id)).not.toContain(order.id);
      const stored = await tdb.db.select().from(salesOrders).where(eq(salesOrders.id, order.id));
      expect(stored[0]?.status).toBe('DRAFT');
      expect((await getOrder(a, confirmed.id)).status).toBe('CONFIRMED');
    });

    it("a company_id sent in the body is ignored: the session's company owns the draft", async () => {
      const response = await b.admin.browser.post(BASE, {
        ...orderInput(b),
        companyId: a.companyId,
        company_id: a.companyId,
      });
      expectStatus(response, 201);
      const id = salesOrderSchema.parse(response.json()).id;
      const [stored] = await tdb.db.select().from(salesOrders).where(eq(salesOrders.id, id));
      expect(stored?.companyId).toBe(b.companyId);
      expect((await a.admin.browser.get(`${BASE}/${id}`)).statusCode).toBe(404);
    });

    it('checks the permission of every action; Manager has them by default', async () => {
      const draft = await createOrder(a);
      const confirmed = await postOrder(a, (await createOrder(a)).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff SO');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      const manager = await signInWithRole(app, a.admin, 'Manager', 'SO Manager');
      expect((await manager.browser.get(BASE)).statusCode).toBe(200);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'Sales order viewer',
          permissions: ['sales.order.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'Sales order viewer', 'SO Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${confirmed.id}/pending`)).statusCode).toBe(200);
      const denied = [
        await viewer.browser.post(BASE, orderInput(a)),
        await patch(viewer, draft.id, orderInput(a)),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${confirmed.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
      ];
      expect(denied.map((response) => response.statusCode)).toEqual([403, 403, 403, 403, 403, 403]);
      const [stored] = await tdb.db
        .select()
        .from(salesOrders)
        .where(eq(salesOrders.id, confirmed.id));
      expect(stored?.status).toBe('CONFIRMED');
    });
  });
});

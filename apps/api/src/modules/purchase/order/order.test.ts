/**
 * Purchase orders: draft CRUD with server-computed GST (INTRA vs INTER, totals = sum of lines, the
 * client's amounts ignored), reference rules (inactive / other company / unknown, UOM decimals),
 * the life cycle (post assigns POR-MMYY-NNNN from the document date, posted is never edited,
 * cancel rules), pending lines, list filters, Excel export, audit, isolation and permissions.
 * Receiving (PARTLY_RECEIVED / RECEIVED, cancel refused after a receipt) is in receipt.test.ts.
 */
import {
  purchaseOrderListResponseSchema,
  purchaseOrderPendingSchema,
  purchaseOrderSchema,
  type PurchaseOrder,
  type PurchaseOrderInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, companies, purchaseOrders } from '../../../db/schema/index.js';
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
  addItem,
  deactivate,
  errorOf,
  expectStatus,
  fieldsOf,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

const BASE = '/api/purchase/orders';

describe.skipIf(testDatabaseUrl() === null)('purchase orders (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: PurchaseCompany;
  let b: PurchaseCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle },
    });
    a = await setUpPurchaseCompany(app, tdb.db, 'PO Company A');
    b = await setUpPurchaseCompany(app, tdb.db, 'PO Company B');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function poInput(co: PurchaseCompany, overrides: Partial<PurchaseOrderInput> = {}) {
    return {
      supplierId: co.supplierMh.id,
      documentDate: '2026-12-05',
      expectedDate: '2026-12-20',
      paymentTermId: co.paymentTermId,
      notes: 'Urgent',
      lines: [
        { itemId: co.steel.id, qty: '10', rate: '100', discountPct: '5', gstRate: 18 },
        { itemId: co.bolt.id, qty: '3', rate: '33.33', discountPct: '0', gstRate: 12 },
      ],
      ...overrides,
    } satisfies PurchaseOrderInput;
  }

  async function createPo(co: PurchaseCompany, body: object = poInput(co)) {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return purchaseOrderSchema.parse(response.json());
  }

  async function postPo(co: PurchaseCompany, id: string): Promise<PurchaseOrder> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return purchaseOrderSchema.parse(response.json());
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
      const po = await createPo(a, {
        ...poInput(a),
        // Amounts sent by the browser are never read.
        lines: poInput(a).lines.map((line) => ({ ...line, taxableAmount: '1', lineTotal: '1' })),
      });
      expect(po).toMatchObject({
        status: 'DRAFT',
        number: null,
        postedAt: null,
        cancelledAt: null,
        documentDate: '2026-12-05',
        expectedDate: '2026-12-20',
        notes: 'Urgent',
        supplier: { id: a.supplierMh.id, code: 'SUP-MH', name: 'Mumbai Metals', stateCode: '27' },
        paymentTerm: { id: a.paymentTermId, name: 'Net 30' },
        taxMode: 'INTRA',
        taxableTotal: '1049.99',
        cgstTotal: '91.50',
        sgstTotal: '91.50',
        igstTotal: '0.00',
        grandTotal: '1232.99',
      });
      expect(po.lines).toEqual([
        expect.objectContaining({
          lineNo: 1,
          item: { id: a.steel.id, code: 'STEEL', name: 'Steel Rod', uomCode: 'KG', uomDecimals: 3 },
          qty: '10.000',
          receivedQty: '0.000',
          pendingQty: '10.000',
          rate: '100.00',
          discountPct: '5.00',
          gstRate: 18,
          taxableAmount: '950.00',
          cgstAmount: '85.50',
          sgstAmount: '85.50',
          igstAmount: '0.00',
          lineTotal: '1121.00',
        }),
        expect.objectContaining({
          lineNo: 2,
          qty: '3.000',
          taxableAmount: '99.99',
          cgstAmount: '6.00',
          sgstAmount: '6.00',
          lineTotal: '111.99',
        }),
      ]);
      expect((await a.admin.browser.get(`${BASE}/${po.id}`)).json()).toEqual(po);
      const [audit] = await audits('purchase.order.create', po.id);
      expect(audit).toMatchObject({
        userId: a.userId,
        companyId: a.companyId,
        entityType: 'purchaseOrder',
        changes: { supplierId: { to: a.supplierMh.id }, grandTotal: { to: '1232.99' } },
      });
    });

    it('uses IGST for a supplier in another state (INTER)', async () => {
      const po = await createPo(a, poInput(a, { supplierId: a.supplierGj.id }));
      expect(po).toMatchObject({
        taxMode: 'INTER',
        taxableTotal: '1049.99',
        cgstTotal: '0.00',
        sgstTotal: '0.00',
        igstTotal: '183.00',
        grandTotal: '1232.99',
      });
      expect(po.lines.map((line) => line.igstAmount)).toEqual(['171.00', '12.00']);
    });

    it('uses IGST while the company has no GST state', async () => {
      const noState = await setUpPurchaseCompany(app, tdb.db, 'No State Co');
      // Company settings may leave the state empty.
      await tdb.db
        .update(companies)
        .set({ stateCode: null })
        .where(eq(companies.id, noState.companyId));
      const po = await createPo(noState, poInput(noState));
      expect(po.taxMode).toBe('INTER');
    });

    it('splits an odd paisa of tax so CGST + SGST always add up; totals = sum of lines', async () => {
      const po = await createPo(
        a,
        poInput(a, {
          lines: [
            { itemId: a.steel.id, qty: '1', rate: '0.17', discountPct: '0', gstRate: 18 },
            { itemId: a.steel.id, qty: '2.5', rate: '7.77', discountPct: '12.5', gstRate: 5 },
            { itemId: a.bolt.id, qty: '7', rate: '19.99', discountPct: '0', gstRate: 28 },
          ],
        }),
      );
      expect(po.lines[0]).toMatchObject({ cgstAmount: '0.02', sgstAmount: '0.01' });
      const sum = (pick: (line: PurchaseOrder['lines'][number]) => string) =>
        po.lines.reduce((total, line) => total + Math.round(Number(pick(line)) * 100), 0);
      expect(Math.round(Number(po.taxableTotal) * 100)).toBe(sum((l) => l.taxableAmount));
      expect(Math.round(Number(po.cgstTotal) * 100)).toBe(sum((l) => l.cgstAmount));
      expect(Math.round(Number(po.sgstTotal) * 100)).toBe(sum((l) => l.sgstAmount));
      expect(Math.round(Number(po.grandTotal) * 100)).toBe(sum((l) => l.lineTotal));
    });

    it('validates the body: supplier, date, lines, GST rate, quantity', async () => {
      const response = await a.admin.browser.post(BASE, {
        supplierId: 'x',
        documentDate: '2026-02-30',
        lines: [{ itemId: a.steel.id, qty: '0', rate: '1', gstRate: 7 }],
      });
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((f) => f.path)).toEqual(
        expect.arrayContaining(['supplierId', 'documentDate', 'lines.0.qty', 'lines.0.gstRate']),
      );
      const empty = await a.admin.browser.post(BASE, { ...poInput(a), lines: [] });
      expect(fieldsOf(empty).map((f) => f.path)).toEqual(['lines']);
    });

    it('refuses more decimals than the unit allows (field error per line)', async () => {
      const response = await a.admin.browser.post(
        BASE,
        poInput(a, {
          lines: [
            { itemId: a.steel.id, qty: '1.125', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: a.bolt.id, qty: '1.5', rate: '1', discountPct: '0', gstRate: 18 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        { path: 'lines.1.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      ]);
    });

    it('refuses inactive, unknown and other-company references in one answer', async () => {
      const old = await addItem(a, 'OLD-ITEM', a.steel);
      await deactivate(a, 'items', old.id);
      const response = await a.admin.browser.post(
        BASE,
        poInput(a, {
          supplierId: b.supplierMh.id,
          paymentTermId: b.paymentTermId,
          lines: [
            { itemId: old.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
            { itemId: b.steel.id, qty: '1', rate: '1', discountPct: '0', gstRate: 18 },
          ],
        }),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'supplierId', code: 'reference_not_found' }),
          expect.objectContaining({ path: 'paymentTermId', code: 'reference_not_found' }),
          {
            path: 'lines.0.itemId',
            code: 'reference_inactive',
            message: 'Item OLD-ITEM is inactive. Choose an active one.',
          },
          expect.objectContaining({ path: 'lines.1.itemId', code: 'reference_not_found' }),
        ]),
      );
    });

    it('keeps a reference that was deactivated after it was saved on the draft', async () => {
      const later = await addItem(a, 'LATER', a.steel);
      const po = await createPo(
        a,
        poInput(a, {
          lines: [{ itemId: later.id, qty: '2', rate: '10', discountPct: '0', gstRate: 18 }],
        }),
      );
      await deactivate(a, 'items', later.id);
      const kept = await patch(
        a.admin,
        po.id,
        poInput(a, {
          lines: [{ itemId: later.id, qty: '3', rate: '10', discountPct: '0', gstRate: 18 }],
        }),
      );
      expect(kept.statusCode).toBe(200);
      expect(purchaseOrderSchema.parse(kept.json()).lines[0]?.qty).toBe('3.000');
    });
  });

  describe('edit and delete (draft only)', () => {
    it('updates a draft with the full input, recomputes amounts and audits the change', async () => {
      const po = await createPo(a);
      const response = await patch(
        a.admin,
        po.id,
        poInput(a, {
          supplierId: a.supplierGj.id,
          paymentTermId: null,
          notes: '',
          lines: [{ itemId: a.steel.id, qty: '4', rate: '50', discountPct: '0', gstRate: 5 }],
        }),
      );
      expect(response.statusCode).toBe(200);
      const updated = purchaseOrderSchema.parse(response.json());
      expect(updated).toMatchObject({
        supplier: { id: a.supplierGj.id },
        paymentTerm: null,
        notes: null,
        taxMode: 'INTER',
        taxableTotal: '200.00',
        igstTotal: '10.00',
        grandTotal: '210.00',
      });
      expect(updated.lines).toHaveLength(1);
      const [audit] = await audits('purchase.order.update', po.id);
      expect(audit?.changes).toMatchObject({
        supplierId: { from: a.supplierMh.id, to: a.supplierGj.id },
        grandTotal: { from: '1232.99', to: '210.00' },
      });
    });

    it('writes nothing for an unchanged save', async () => {
      const po = await createPo(a);
      const same = await patch(a.admin, po.id, poInput(a));
      expect(same.json()).toEqual(po);
      expect(await audits('purchase.order.update', po.id)).toHaveLength(0);
    });

    it('deletes a draft (204, audited); a posted order cannot be edited or deleted', async () => {
      const draft = await createPo(a);
      expect((await remove(a.admin, draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('purchase.order.delete', draft.id)).toHaveLength(1);

      const posted = await postPo(a, (await createPo(a)).id);
      const edit = await patch(a.admin, posted.id, poInput(a));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit)).toMatchObject({
        code: 'not_allowed',
        message: "This purchase order is posted, so it can't be changed. Cancel it instead.",
      });
      expect((await remove(a.admin, posted.id)).statusCode).toBe(409);
    });
  });

  describe('post and cancel', () => {
    it('posts: DRAFT → SENT with the POR number from the document date (back-dated month)', async () => {
      const first = await postPo(
        a,
        (await createPo(a, poInput(a, { documentDate: '2025-03-31' }))).id,
      );
      const second = await postPo(
        a,
        (await createPo(a, poInput(a, { documentDate: '2025-03-01' }))).id,
      );
      const april = await postPo(
        a,
        (await createPo(a, poInput(a, { documentDate: '2025-04-02' }))).id,
      );
      expect([first.number, second.number, april.number]).toEqual([
        'POR-0325-0000',
        'POR-0325-0001',
        'POR-0425-0000',
      ]);
      expect(first).toMatchObject({ status: 'SENT' });
      expect(first.postedAt).not.toBeNull();
      const [audit] = await audits('purchase.order.post', first.id);
      expect(audit?.changes).toEqual({
        number: { to: 'POR-0325-0000' },
        status: { from: 'DRAFT', to: 'SENT' },
      });

      const again = await a.admin.browser.post(`${BASE}/${first.id}/post`);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).message).toBe('This purchase order is already posted.');
    });

    it("company B's series is separate from company A's", async () => {
      const posted = await postPo(
        b,
        (await createPo(b, poInput(b, { documentDate: '2025-03-10' }))).id,
      );
      expect(posted.number).toBe('POR-0325-0000');
    });

    it('cancels a sent order (no receipt): SENT → CANCELLED, audited; never twice', async () => {
      const posted = await postPo(a, (await createPo(a)).id);
      const response = await a.admin.browser.post(`${BASE}/${posted.id}/cancel`);
      expect(response.statusCode).toBe(200);
      const cancelled = purchaseOrderSchema.parse(response.json());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: posted.number });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(await audits('purchase.order.cancel', posted.id)).toHaveLength(1);

      const twice = await a.admin.browser.post(`${BASE}/${posted.id}/cancel`);
      expect(errorOf(twice).message).toBe('This purchase order is already cancelled.');
      const post = await a.admin.browser.post(`${BASE}/${posted.id}/post`);
      expect(errorOf(post).message).toBe(
        "This purchase order is cancelled, so it can't be posted.",
      );
    });

    it('a draft is deleted, not cancelled', async () => {
      const draft = await createPo(a);
      const response = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).message).toBe(
        'This purchase order is a draft. Delete it instead of cancelling.',
      );
    });
  });

  describe('pending lines', () => {
    it('lists every line with its pending qty for a sent order, none for a draft', async () => {
      const draft = await createPo(a);
      const none = purchaseOrderPendingSchema.parse(
        (await a.admin.browser.get(`${BASE}/${draft.id}/pending`)).json(),
      );
      expect(none.lines).toEqual([]);

      const sent = await postPo(a, draft.id);
      const pending = purchaseOrderPendingSchema.parse(
        (await a.admin.browser.get(`${BASE}/${sent.id}/pending`)).json(),
      );
      expect(pending.purchaseOrder).toMatchObject({ id: sent.id, status: 'SENT' });
      expect(pending.lines).toEqual([
        {
          purchaseOrderLineId: sent.lines[0]?.id,
          item: sent.lines[0]?.item,
          pendingQty: '10.000',
          enteredUom: { id: a.steel.uom.id, code: 'KG', decimals: 3 },
          uomFactor: '1.000',
          rate: '100.00',
          discountPct: '5.00',
          gstRate: 18,
        },
        {
          purchaseOrderLineId: sent.lines[1]?.id,
          item: sent.lines[1]?.item,
          pendingQty: '3.000',
          enteredUom: { id: a.bolt.uom.id, code: 'NOS', decimals: 0 },
          uomFactor: '1.000',
          rate: '33.33',
          discountPct: '0.00',
          gstRate: 12,
        },
      ]);
    });
  });

  describe('list and export', () => {
    it('filters by status, supplier and dates, searches number and supplier name, sorts', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'PO List Co');
      const one = await createPo(co, poInput(co, { documentDate: '2026-01-10' }));
      const two = await postPo(
        co,
        (
          await createPo(
            co,
            poInput(co, { supplierId: co.supplierGj.id, documentDate: '2026-02-10' }),
          )
        ).id,
      );
      const list = async (query: string) =>
        purchaseOrderListResponseSchema
          .parse((await co.admin.browser.get(`${BASE}?${query}`)).json())
          .items.map((row) => row.id);

      expect(await list('sort=documentDate')).toEqual([one.id, two.id]);
      expect(await list('sort=documentDate&dir=desc')).toEqual([two.id, one.id]);
      expect(await list('status=SENT')).toEqual([two.id]);
      expect(await list(`supplierId=${co.supplierMh.id}`)).toEqual([one.id]);
      expect(await list('dateFrom=2026-02-01&dateTo=2026-02-28')).toEqual([two.id]);
      expect(await list('q=gujarat')).toEqual([two.id]);
      expect(await list(`q=${encodeURIComponent(two.number ?? '')}`)).toEqual([two.id]);
      const page = purchaseOrderListResponseSchema.parse(
        (await co.admin.browser.get(`${BASE}?pageSize=1&q=metals`)).json(),
      );
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 1 });
      expect(page.items[0]).not.toHaveProperty('lines');
    });

    it('exports the filtered rows as Excel and audits the export', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'PO Export Co');
      const posted = await postPo(co, (await createPo(co)).id);
      const response = await co.admin.browser.get(`${BASE}/export?status=SENT`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/purchase-orders-.*\.xlsx/);
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Number',
        'Date',
        'Supplier code',
        'Supplier',
        'Status',
        'Expected date',
        'Payment term',
        'GST',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Total',
      ]);
      expect(rows).toHaveLength(2);
      expect(rows[1]?.slice(0, 5)).toEqual([
        posted.number ?? '',
        '2026-12-05',
        'SUP-MH',
        'Mumbai Metals',
        'Sent',
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'purchase.order.export'), eq(auditLog.companyId, co.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1, filters: { status: 'SENT' } });
    });
  });

  describe('isolation and permissions', () => {
    it("another company's order is not found, for every action", async () => {
      const po = await createPo(a);
      for (const response of [
        await b.admin.browser.get(`${BASE}/${po.id}`),
        await b.admin.browser.get(`${BASE}/${po.id}/pending`),
        await patch(b.admin, po.id, poInput(b)),
        await remove(b.admin, po.id),
        await b.admin.browser.post(`${BASE}/${po.id}/post`),
        await b.admin.browser.post(`${BASE}/${po.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const listB = purchaseOrderListResponseSchema.parse((await b.admin.browser.get(BASE)).json());
      expect(listB.items.map((row) => row.id)).not.toContain(po.id);
      const [stored] = await tdb.db
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, po.id));
      expect(stored?.status).toBe('DRAFT');
    });

    it('checks the permission of every action', async () => {
      const draft = await createPo(a);
      const sent = await postPo(a, (await createPo(a)).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff Buyer');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'PO viewer',
          permissions: ['purchase.order.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'PO viewer', 'Viewer');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/${sent.id}/pending`)).statusCode).toBe(200);
      const denied = [
        await viewer.browser.post(BASE, poInput(a)),
        await patch(viewer, draft.id, poInput(a)),
        await remove(viewer, draft.id),
        await viewer.browser.post(`${BASE}/${draft.id}/post`),
        await viewer.browser.post(`${BASE}/${sent.id}/cancel`),
        await viewer.browser.get(`${BASE}/export`),
      ];
      expect(denied.map((response) => response.statusCode)).toEqual([403, 403, 403, 403, 403, 403]);
      const [stored] = await tdb.db
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, sent.id));
      expect(stored?.status).toBe('SENT');
    });
  });
});

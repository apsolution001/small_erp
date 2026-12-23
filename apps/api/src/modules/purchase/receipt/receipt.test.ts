/**
 * Goods receipts: draft CRUD and references, posting (GRN number, stock IN, PO received qty and
 * status), over-receipt (on save, on post, two posts at once), cancel (stock reversed, PO qty
 * back, refused when the stock was used or a return / bill refers to it), returnable lines, list,
 * export, audit, isolation and permissions. `balanceDrift` is checked after every test.
 */
import { randomUUID } from 'node:crypto';
import {
  goodsReceiptListResponseSchema,
  goodsReceiptReturnableSchema,
  goodsReceiptSchema,
  purchaseOrderPendingSchema,
  purchaseOrderSchema,
  type GoodsReceipt,
  type GoodsReceiptInput,
  type PurchaseOrder,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLog,
  goodsReceiptLines,
  goodsReceipts,
  purchaseBillGoodsReceipts,
  purchaseBills,
  purchaseReturns,
  stockLedger,
} from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { postStock } from '../../../core/stock/stock.service.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  addWarehouse,
  deactivate,
  errorOf,
  expectStatus,
  fieldsOf,
  onHand,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

const BASE = '/api/purchase/receipts';
const ORDERS = '/api/purchase/orders';

describe.skipIf(testDatabaseUrl() === null)('goods receipts (needs the test database)', () => {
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
    a = await setUpPurchaseCompany(app, tdb.db, 'GRN Company A');
    b = await setUpPurchaseCompany(app, tdb.db, 'GRN Company B');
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

  /** A posted (SENT) PO: steel 10 KG + bolt 4 NOS from the MH supplier. */
  async function sentPo(co: PurchaseCompany, steelQty = '10'): Promise<PurchaseOrder> {
    const created = await co.admin.browser.post(ORDERS, {
      supplierId: co.supplierMh.id,
      documentDate: '2026-12-01',
      lines: [
        { itemId: co.steel.id, qty: steelQty, rate: '100', gstRate: 18 },
        { itemId: co.bolt.id, qty: '4', rate: '5', gstRate: 18 },
      ],
    });
    expectStatus(created, 201);
    const posted = await co.admin.browser.post(
      `${ORDERS}/${purchaseOrderSchema.parse(created.json()).id}/post`,
    );
    expectStatus(posted, 200);
    return purchaseOrderSchema.parse(posted.json());
  }

  async function order(co: PurchaseCompany, id: string): Promise<PurchaseOrder> {
    return purchaseOrderSchema.parse((await co.admin.browser.get(`${ORDERS}/${id}`)).json());
  }

  function freeInput(co: PurchaseCompany, overrides: Partial<GoodsReceiptInput> = {}) {
    return {
      supplierId: co.supplierMh.id,
      documentDate: '2026-12-06',
      warehouseId: co.warehouse.id,
      supplierDocNo: 'DC-77',
      notes: 'Gate 2',
      lines: [
        { itemId: co.steel.id, qty: '2.5' },
        { itemId: co.bolt.id, qty: '3' },
      ],
      ...overrides,
    } satisfies GoodsReceiptInput;
  }

  /** A GRN body against `po`: steel line qty `steelQty` (+ bolt `boltQty` when given). */
  function poInput(
    co: PurchaseCompany,
    po: PurchaseOrder,
    steelQty: string,
    boltQty?: string,
  ): GoodsReceiptInput {
    const [steelLine, boltLine] = po.lines;
    return freeInput(co, {
      purchaseOrderId: po.id,
      lines: [
        { itemId: co.steel.id, qty: steelQty, purchaseOrderLineId: steelLine?.id ?? null },
        ...(boltQty === undefined
          ? []
          : [{ itemId: co.bolt.id, qty: boltQty, purchaseOrderLineId: boltLine?.id ?? null }]),
      ],
    });
  }

  async function createGrn(co: PurchaseCompany, body: object): Promise<GoodsReceipt> {
    const response = await co.admin.browser.post(BASE, body);
    expectStatus(response, 201);
    return goodsReceiptSchema.parse(response.json());
  }

  async function postGrn(co: PurchaseCompany, id: string): Promise<GoodsReceipt> {
    const response = await co.admin.browser.post(`${BASE}/${id}/post`);
    expectStatus(response, 200);
    return goodsReceiptSchema.parse(response.json());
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

  function ledgerOf(grnId: string) {
    return tdb.db
      .select()
      .from(stockLedger)
      .where(and(eq(stockLedger.documentType, 'goodsReceipt'), eq(stockLedger.documentId, grnId)));
  }

  // ---------- tests ----------

  describe('draft', () => {
    it('creates a free draft (no PO): no number, no stock, audited', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Draft Co');
      const grn = await createGrn(co, freeInput(co));
      expect(grn).toMatchObject({
        status: 'DRAFT',
        number: null,
        documentDate: '2026-12-06',
        supplier: { id: co.supplierMh.id, code: 'SUP-MH', stateCode: '27' },
        purchaseOrder: null,
        warehouse: { id: co.warehouse.id, code: 'MAIN', name: 'Main Store' },
        supplierDocNo: 'DC-77',
        notes: 'Gate 2',
      });
      expect(grn.lines).toEqual([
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
          purchaseOrderLineId: null,
        }),
        expect.objectContaining({ lineNo: 2, qty: '3.000' }),
      ]);
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('0.000');
      expect(await ledgerOf(grn.id)).toHaveLength(0);
      expect((await co.admin.browser.get(`${BASE}/${grn.id}`)).json()).toEqual(grn);
      expect(await audits('purchase.receipt.create', grn.id)).toHaveLength(1);
    });

    it('validates references: inactive warehouse, other-company item, unit decimals', async () => {
      const old = await addWarehouse(a, 'OLD-WH');
      await deactivate(a, 'warehouses', old.id);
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

    it('refuses an order line without a purchase order', async () => {
      const po = await sentPo(a);
      const response = await a.admin.browser.post(BASE, {
        ...poInput(a, po, '1'),
        purchaseOrderId: null,
      });
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.0.purchaseOrderLineId' }),
      ]);
    });

    it('against a PO: same supplier, a sent order, its own lines, same item, pending qty', async () => {
      const po = await sentPo(a);
      const other = await sentPo(a);
      const [steelLine, boltLine] = po.lines;

      const wrongSupplier = await a.admin.browser.post(BASE, {
        ...poInput(a, po, '1'),
        supplierId: a.supplierGj.id,
      });
      expect(fieldsOf(wrongSupplier)).toEqual([
        expect.objectContaining({ path: 'purchaseOrderId', code: 'supplier_mismatch' }),
      ]);

      const lines = await a.admin.browser.post(
        BASE,
        freeInput(a, {
          purchaseOrderId: po.id,
          lines: [
            { itemId: a.steel.id, qty: '1', purchaseOrderLineId: other.lines[0]?.id ?? null },
            { itemId: a.steel.id, qty: '1', purchaseOrderLineId: boltLine?.id ?? null },
            { itemId: a.steel.id, qty: '1' },
            { itemId: a.steel.id, qty: '10.5', purchaseOrderLineId: steelLine?.id ?? null },
          ],
        }),
      );
      expect(fieldsOf(lines)).toEqual([
        expect.objectContaining({
          path: 'lines.0.purchaseOrderLineId',
          code: 'reference_not_found',
        }),
        expect.objectContaining({ path: 'lines.1.itemId', code: 'item_mismatch' }),
        expect.objectContaining({ path: 'lines.2.purchaseOrderLineId', code: 'required' }),
        {
          path: 'lines.3.qty',
          code: 'over_receipt',
          message: `Only 10 KG is still pending on purchase order ${po.number ?? ''}.`,
        },
      ]);

      // A draft PO is not receivable (not found), nor is a cancelled one.
      const draftPo = await a.admin.browser.post(ORDERS, {
        supplierId: a.supplierMh.id,
        documentDate: '2026-12-01',
        lines: [{ itemId: a.steel.id, qty: '1', rate: '1', gstRate: 18 }],
      });
      const draftPoId = purchaseOrderSchema.parse(draftPo.json()).id;
      const againstDraft = await a.admin.browser.post(BASE, {
        ...freeInput(a),
        purchaseOrderId: draftPoId,
      });
      expect(fieldsOf(againstDraft)[0]).toMatchObject({ path: 'purchaseOrderId' });

      expectStatus(await a.admin.browser.post(`${ORDERS}/${other.id}/cancel`), 200);
      const cancelled = await a.admin.browser.post(BASE, poInput(a, other, '1'));
      expect(fieldsOf(cancelled)).toEqual([
        expect.objectContaining({ path: 'purchaseOrderId', code: 'not_receivable' }),
      ]);
    });

    it('updates a draft with the full input (audited); nothing changed → no audit', async () => {
      const grn = await createGrn(a, freeInput(a));
      const same = await patch(a.admin, grn.id, freeInput(a));
      expect(same.json()).toEqual(grn);
      expect(await audits('purchase.receipt.update', grn.id)).toHaveLength(0);

      const response = await patch(
        a.admin,
        grn.id,
        freeInput(a, { supplierDocNo: '', lines: [{ itemId: a.steel.id, qty: '7' }] }),
      );
      expect(response.statusCode).toBe(200);
      expect(goodsReceiptSchema.parse(response.json())).toMatchObject({
        supplierDocNo: null,
        lines: [expect.objectContaining({ lineNo: 1, qty: '7.000' })],
      });
      const [audit] = await audits('purchase.receipt.update', grn.id);
      expect(audit?.changes).toMatchObject({ supplierDocNo: { from: 'DC-77', to: null } });
    });

    it('deletes a draft; a posted GRN is never edited or deleted', async () => {
      const draft = await createGrn(a, freeInput(a));
      expect((await remove(a.admin, draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('purchase.receipt.delete', draft.id)).toHaveLength(1);

      const posted = await postGrn(a, (await createGrn(a, freeInput(a))).id);
      const edit = await patch(a.admin, posted.id, freeInput(a));
      expect(edit.statusCode).toBe(409);
      expect(errorOf(edit).message).toBe(
        "This goods receipt is posted, so it can't be changed. Cancel it instead.",
      );
      expect((await remove(a.admin, posted.id)).statusCode).toBe(409);
      const again = await a.admin.browser.post(`${BASE}/${posted.id}/post`);
      expect(errorOf(again).message).toBe('This goods receipt is already posted.');
    });
  });

  describe('post', () => {
    it('posts a free GRN: GRN number from the document date and stock IN', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Post Co');
      const draft = await createGrn(co, freeInput(co, { documentDate: '2026-11-30' }));
      const posted = await postGrn(co, draft.id);
      expect(posted).toMatchObject({ status: 'POSTED', number: 'GRN-1126-0000' });
      expect(posted.postedAt).not.toBeNull();
      const second = await postGrn(co, (await createGrn(co, freeInput(co))).id);
      expect(second.number).toBe('GRN-1226-0000');

      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('5.000');
      expect(await onHand(tdb.db, co, co.bolt.id, co.warehouse.id)).toBe('6.000');
      const ledger = await ledgerOf(posted.id);
      expect(ledger).toHaveLength(2);
      expect(ledger.find((row) => row.itemId === co.steel.id)).toMatchObject({
        qtyIn: '2.500',
        qtyOut: '0.000',
        warehouseId: co.warehouse.id,
        postingDate: '2026-11-30',
        documentLineId: posted.lines[0]?.id,
        createdBy: co.userId,
      });
      const [audit] = await audits('purchase.receipt.post', posted.id);
      expect(audit?.changes).toEqual({
        number: { to: 'GRN-1126-0000' },
        status: { from: 'DRAFT', to: 'POSTED' },
      });
    });

    it('refuses to post when an item was deactivated after the draft (stock engine rule)', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Inactive Co');
      const draft = await createGrn(co, freeInput(co));
      await deactivate(co, 'items', co.bolt.id);
      const response = await co.admin.browser.post(`${BASE}/${draft.id}/post`);
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.1.itemId', code: 'reference_inactive' }),
      ]);
      const [stored] = await tdb.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, draft.id));
      expect(stored).toMatchObject({ status: 'DRAFT', number: null });
    });

    it('receives against a PO: received qty and status PARTLY_RECEIVED → RECEIVED', async () => {
      const po = await sentPo(a);
      const first = await postGrn(a, (await createGrn(a, poInput(a, po, '4', '4'))).id);
      expect(first.purchaseOrder).toEqual({ id: po.id, number: po.number });
      let current = await order(a, po.id);
      expect(current.status).toBe('PARTLY_RECEIVED');
      expect(current.lines.map((l) => [l.receivedQty, l.pendingQty])).toEqual([
        ['4.000', '6.000'],
        ['4.000', '0.000'],
      ]);
      const [audit] = await audits('purchase.receipt.post', first.id);
      expect(audit?.changes).toMatchObject({
        purchaseOrder: { id: po.id, status: { from: 'SENT', to: 'PARTLY_RECEIVED' } },
      });

      const pending = purchaseOrderPendingSchema.parse(
        (await a.admin.browser.get(`${ORDERS}/${po.id}/pending`)).json(),
      );
      expect(pending.lines).toEqual([
        expect.objectContaining({ purchaseOrderLineId: po.lines[0]?.id, pendingQty: '6.000' }),
      ]);

      // Two GRN lines may share one PO line; together they finish it.
      const [steelLine] = po.lines;
      await postGrn(
        a,
        (
          await createGrn(
            a,
            freeInput(a, {
              purchaseOrderId: po.id,
              lines: [
                { itemId: a.steel.id, qty: '2.5', purchaseOrderLineId: steelLine?.id ?? null },
                { itemId: a.steel.id, qty: '3.5', purchaseOrderLineId: steelLine?.id ?? null },
              ],
            }),
          )
        ).id,
      );
      current = await order(a, po.id);
      expect(current.status).toBe('RECEIVED');
      expect(current.lines.map((l) => l.pendingQty)).toEqual(['0.000', '0.000']);

      const full = await a.admin.browser.post(BASE, poInput(a, po, '1'));
      expect(fieldsOf(full)).toEqual([
        expect.objectContaining({ path: 'purchaseOrderId', code: 'not_receivable' }),
      ]);
      const cancelPo = await a.admin.browser.post(`${ORDERS}/${po.id}/cancel`);
      expect(cancelPo.statusCode).toBe(409);
      expect(errorOf(cancelPo).message).toBe(
        `Goods were already received against ${po.number ?? ''}, so it can't be cancelled. Cancel those goods receipts first.`,
      );
    });

    it('re-checks the pending qty when posting (drafts saved before another GRN posted)', async () => {
      const po = await sentPo(a);
      const one = await createGrn(a, poInput(a, po, '6'));
      const two = await createGrn(a, poInput(a, po, '6'));
      await postGrn(a, one.id);
      const response = await a.admin.browser.post(`${BASE}/${two.id}/post`);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response)).toMatchObject({
        code: 'not_allowed',
        message: `Only 4 KG of Steel Rod is still pending on ${po.number ?? ''}. Lower the quantity on this goods receipt.`,
        details: {
          lines: [
            { path: 'lines.0.qty', itemCode: 'STEEL', pendingQty: '4.000', requestedQty: '6.000' },
          ],
        },
      });
      const [stored] = await tdb.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, two.id));
      expect(stored).toMatchObject({ status: 'DRAFT', number: null });
      expect(await ledgerOf(two.id)).toHaveLength(0);
      expect((await order(a, po.id)).lines[0]?.receivedQty).toBe('6.000');
    });

    it('two GRNs posting at the same moment never over-receive', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Race Co');
      const po = await sentPo(co);
      const drafts = await Promise.all([0, 1, 2].map(() => createGrn(co, poInput(co, po, '6'))));
      const results = await Promise.all(
        drafts.map((draft) => co.admin.browser.post(`${BASE}/${draft.id}/post`)),
      );
      const codes = results.map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 409, 409]);
      const current = await order(co, po.id);
      expect(current.lines[0]?.receivedQty).toBe('6.000');
      expect(current.status).toBe('PARTLY_RECEIVED');
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('6.000');
    });
  });

  describe('cancel', () => {
    it('reverses the stock and the PO received qty (status back to SENT)', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Cancel Co');
      const po = await sentPo(co);
      const grn = await postGrn(co, (await createGrn(co, poInput(co, po, '10', '4'))).id);
      expect((await order(co, po.id)).status).toBe('RECEIVED');

      const response = await co.admin.browser.post(`${BASE}/${grn.id}/cancel`);
      expect(response.statusCode).toBe(200);
      const cancelled = goodsReceiptSchema.parse(response.json());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', number: grn.number });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('0.000');
      // Append-only ledger: the reversal rows sit next to the original ones.
      expect(await ledgerOf(grn.id)).toHaveLength(4);
      const current = await order(co, po.id);
      expect(current.status).toBe('SENT');
      expect(current.lines.map((l) => l.receivedQty)).toEqual(['0.000', '0.000']);
      const [audit] = await audits('purchase.receipt.cancel', grn.id);
      expect(audit?.changes).toMatchObject({
        status: { from: 'POSTED', to: 'CANCELLED' },
        purchaseOrder: { id: po.id, status: { from: 'RECEIVED', to: 'SENT' } },
      });

      const twice = await co.admin.browser.post(`${BASE}/${grn.id}/cancel`);
      expect(errorOf(twice).message).toBe('This goods receipt is already cancelled.');
      // With nothing received any more, the PO itself can be cancelled.
      expectStatus(await co.admin.browser.post(`${ORDERS}/${po.id}/cancel`), 200);
    });

    it('one of two receipts cancelled: PO goes back to PARTLY_RECEIVED', async () => {
      const po = await sentPo(a);
      await postGrn(a, (await createGrn(a, poInput(a, po, '5'))).id);
      const second = await postGrn(a, (await createGrn(a, poInput(a, po, '5', '4'))).id);
      expect((await order(a, po.id)).status).toBe('RECEIVED');
      expectStatus(await a.admin.browser.post(`${BASE}/${second.id}/cancel`), 200);
      const current = await order(a, po.id);
      expect(current.status).toBe('PARTLY_RECEIVED');
      expect(current.lines.map((l) => l.receivedQty)).toEqual(['5.000', '0.000']);
    });

    it('is refused when the received stock was already used (insufficient_stock)', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Used Co');
      const po = await sentPo(co);
      const grn = await postGrn(co, (await createGrn(co, poInput(co, po, '10'))).id);
      // Another document takes 7 KG out (as a challan or adjustment would).
      await withTenant(tdb.db, co.companyId, (t) =>
        postStock(t, {
          documentType: 'stockAdjustment',
          documentId: randomUUID(),
          postingDate: '2026-12-07',
          userId: co.userId,
          lines: [
            { itemId: co.steel.id, warehouseId: co.warehouse.id, qty: '7', direction: 'OUT' },
          ],
        }),
      );
      const response = await co.admin.browser.post(`${BASE}/${grn.id}/cancel`);
      expect(response.statusCode).toBe(422);
      expect(errorOf(response)).toMatchObject({
        code: 'insufficient_stock',
        message: 'Only 3 KG of Steel Rod in Main Store.',
      });
      const [stored] = await tdb.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, grn.id));
      expect(stored?.status).toBe('POSTED');
      const current = await order(co, po.id);
      expect(current.status).toBe('PARTLY_RECEIVED');
      expect(current.lines[0]?.receivedQty).toBe('10.000');
      expect(await onHand(tdb.db, co, co.steel.id, co.warehouse.id)).toBe('3.000');
    });

    it('is refused while a purchase return or a purchase bill refers to the GRN', async () => {
      const grn = await postGrn(a, (await createGrn(a, freeInput(a))).id);
      const audit = { companyId: a.companyId, createdBy: a.userId, updatedBy: a.userId };
      const [ret] = await tdb.db
        .insert(purchaseReturns)
        .values({
          ...audit,
          documentDate: '2026-12-07',
          supplierId: a.supplierMh.id,
          goodsReceiptId: grn.id,
          warehouseId: a.warehouse.id,
        })
        .returning({ id: purchaseReturns.id });
      const blockedByReturn = await a.admin.browser.post(`${BASE}/${grn.id}/cancel`);
      expect(blockedByReturn.statusCode).toBe(409);
      expect(errorOf(blockedByReturn).message).toBe(
        "A draft purchase return refers to this goods receipt, so it can't be cancelled. Delete that draft first.",
      );
      await tdb.db
        .update(purchaseReturns)
        .set({ status: 'CANCELLED' })
        .where(eq(purchaseReturns.id, ret?.id ?? ''));

      const [bill] = await tdb.db
        .insert(purchaseBills)
        .values({
          ...audit,
          number: 'PBL-1226-0000',
          status: 'POSTED',
          documentDate: '2026-12-07',
          supplierId: a.supplierMh.id,
          supplierBillNo: 'INV-9',
          supplierBillDate: '2026-12-07',
          taxMode: 'INTRA',
        })
        .returning({ id: purchaseBills.id });
      await tdb.db.insert(purchaseBillGoodsReceipts).values({
        companyId: a.companyId,
        purchaseBillId: bill?.id ?? '',
        goodsReceiptId: grn.id,
      });
      const blockedByBill = await a.admin.browser.post(`${BASE}/${grn.id}/cancel`);
      expect(errorOf(blockedByBill).message).toBe(
        "Purchase bill PBL-1226-0000 refers to this goods receipt, so it can't be cancelled. Cancel it first.",
      );
      await tdb.db
        .update(purchaseBills)
        .set({ status: 'CANCELLED' })
        .where(eq(purchaseBills.id, bill?.id ?? ''));

      expectStatus(await a.admin.browser.post(`${BASE}/${grn.id}/cancel`), 200);
    });

    it('a draft is deleted, not cancelled', async () => {
      const draft = await createGrn(a, freeInput(a));
      const response = await a.admin.browser.post(`${BASE}/${draft.id}/cancel`);
      expect(errorOf(response).message).toBe(
        'This goods receipt is a draft. Delete it instead of cancelling.',
      );
    });
  });

  describe('returnable lines', () => {
    it('lists qty − returned per line of a posted GRN; none for a draft', async () => {
      const draft = await createGrn(a, freeInput(a));
      const none = goodsReceiptReturnableSchema.parse(
        (await a.admin.browser.get(`${BASE}/${draft.id}/returnable`)).json(),
      );
      expect(none.lines).toEqual([]);

      const posted = await postGrn(a, draft.id);
      const [steelLine, boltLine] = posted.lines;
      await tdb.db
        .update(goodsReceiptLines)
        .set({ returnedQty: '3' })
        .where(eq(goodsReceiptLines.id, boltLine?.id ?? ''));
      await tdb.db
        .update(goodsReceiptLines)
        .set({ returnedQty: '1' })
        .where(eq(goodsReceiptLines.id, steelLine?.id ?? ''));
      const returnable = goodsReceiptReturnableSchema.parse(
        (await a.admin.browser.get(`${BASE}/${posted.id}/returnable`)).json(),
      );
      expect(returnable.goodsReceipt).toMatchObject({ id: posted.id, status: 'POSTED' });
      expect(returnable.lines).toEqual([
        {
          goodsReceiptLineId: steelLine?.id,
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
    it('filters by status, supplier, PO and dates; searches number and supplier name', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN List Co');
      const po = await sentPo(co);
      const free = await createGrn(co, freeInput(co, { documentDate: '2026-10-01' }));
      const onPo = await postGrn(co, (await createGrn(co, poInput(co, po, '1'))).id);
      const list = async (query: string) =>
        goodsReceiptListResponseSchema
          .parse((await co.admin.browser.get(`${BASE}?${query}`)).json())
          .items.map((row) => row.id);

      expect(await list('sort=documentDate')).toEqual([free.id, onPo.id]);
      expect(await list('status=POSTED')).toEqual([onPo.id]);
      expect(await list(`purchaseOrderId=${po.id}`)).toEqual([onPo.id]);
      expect(await list(`supplierId=${co.supplierGj.id}`)).toEqual([]);
      expect(await list('dateTo=2026-10-31')).toEqual([free.id]);
      expect(await list('q=mumbai')).toEqual([free.id, onPo.id]);
      expect(await list(`q=${encodeURIComponent(onPo.number ?? '')}`)).toEqual([onPo.id]);
    });

    it('exports Excel and audits it', async () => {
      const co = await setUpPurchaseCompany(app, tdb.db, 'GRN Export Co');
      const grn = await postGrn(co, (await createGrn(co, freeInput(co))).id);
      const response = await co.admin.browser.get(`${BASE}/export`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(/goods-receipts-.*\.xlsx/);
      expect(await readXlsxRows(response.rawPayload)).toEqual([
        [
          'Number',
          'Date',
          'Supplier code',
          'Supplier',
          'Purchase order',
          'Warehouse',
          'Supplier document no.',
          'Status',
        ],
        [
          grn.number ?? '',
          '2026-12-06',
          'SUP-MH',
          'Mumbai Metals',
          '',
          'Main Store',
          'DC-77',
          'Posted',
        ],
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'purchase.receipt.export'), eq(auditLog.companyId, co.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1 });
    });
  });

  describe('isolation and permissions', () => {
    it("another company's GRN is not found; its PO and warehouse can't be used", async () => {
      const grn = await createGrn(a, freeInput(a));
      for (const response of [
        await b.admin.browser.get(`${BASE}/${grn.id}`),
        await b.admin.browser.get(`${BASE}/${grn.id}/returnable`),
        await patch(b.admin, grn.id, freeInput(b)),
        await remove(b.admin, grn.id),
        await b.admin.browser.post(`${BASE}/${grn.id}/post`),
        await b.admin.browser.post(`${BASE}/${grn.id}/cancel`),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const poOfA = await sentPo(a);
      const response = await b.admin.browser.post(BASE, {
        ...freeInput(b),
        warehouseId: a.warehouse.id,
        purchaseOrderId: poOfA.id,
      });
      expect(fieldsOf(response).map((f) => [f.path, f.code])).toEqual(
        expect.arrayContaining([
          ['warehouseId', 'reference_not_found'],
          ['purchaseOrderId', 'reference_not_found'],
        ]),
      );
      const [stored] = await tdb.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, grn.id));
      expect(stored?.status).toBe('DRAFT');
    });

    it('checks the permission of every action', async () => {
      const draft = await createGrn(a, freeInput(a));
      const posted = await postGrn(a, (await createGrn(a, freeInput(a))).id);
      const staff = await signInWithRole(app, a.admin, 'Staff', 'Staff Storekeeper');
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);

      expectStatus(
        await a.admin.browser.post('/api/settings/roles', {
          name: 'GRN viewer',
          permissions: ['purchase.receipt.view'],
        }),
        201,
      );
      const viewer = await signInWithRole(app, a.admin, 'GRN viewer', 'GRN Viewer');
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
      const [stored] = await tdb.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, draft.id));
      expect(stored?.status).toBe('DRAFT');
    });
  });
});

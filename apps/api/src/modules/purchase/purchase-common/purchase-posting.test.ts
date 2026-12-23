/**
 * Purchase documents of a company that does not require posting them (owner 2026-12-23): saving posts
 * the document in the same transaction (number, status, stock, ONE audit row) with only the create /
 * edit permission; a refused save leaves nothing behind; an older draft is posted by its next save.
 * A sent order stays editable until a receipt or bill refers to it; posted receipts, bills and
 * returns are never edited. `balanceDrift` is checked after every test.
 */
import {
  goodsReceiptSchema,
  purchaseBillSchema,
  purchaseOrderSchema,
  purchaseReturnSchema,
  stockTransferSchema,
  type GoodsReceipt,
  type PurchaseBill,
  type PurchaseOrder,
  type PurchasePosting,
  type PurchaseReturn,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, goodsReceipts, purchaseReturns } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  addWarehouse,
  errorOf,
  expectStatus,
  fieldsOf,
  onHand,
  setPurchasePosting,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from './test-support.js';

const ORDERS = '/api/purchase/orders';
const RECEIPTS = '/api/purchase/receipts';
const BILLS = '/api/purchase/bills';
const RETURNS = '/api/purchase/returns';
const ALL_OFF: PurchasePosting = {
  purchaseOrderPostingRequired: false,
  goodsReceiptPostingRequired: false,
  purchaseBillPostingRequired: false,
  purchaseReturnPostingRequired: false,
};

describe.skipIf(testDatabaseUrl() === null)(
  'purchase documents posted by saving (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: PurchaseCompany;
    let billNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
      co = await setUpPurchaseCompany(app, tdb.db, 'Purchase Posting Co');
    }, DB_HOOK_TIMEOUT_MS);

    beforeEach(async () => {
      await setPurchasePosting(co, ALL_OFF);
    });

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const steelOnHand = (warehouseId = co.warehouse.id) =>
      onHand(tdb.db, co, co.steel.id, warehouseId);

    const orderInput = (qty = '10', overrides: object = {}) => ({
      supplierId: co.supplierMh.id,
      documentDate: '2026-12-01',
      lines: [{ itemId: co.steel.id, qty, rate: '100', gstRate: 18 }],
      ...overrides,
    });
    const receiptInput = (qty: string, order: PurchaseOrder | null, overrides: object = {}) => ({
      supplierId: co.supplierMh.id,
      purchaseOrderId: order?.id ?? null,
      documentDate: '2026-12-06',
      warehouseId: co.warehouse.id,
      lines: [{ itemId: co.steel.id, qty, purchaseOrderLineId: order?.lines[0]?.id ?? null }],
      ...overrides,
    });
    const billInput = (receipt: GoodsReceipt, qty: string, overrides: object = {}) => ({
      supplierId: co.supplierMh.id,
      goodsReceiptIds: [receipt.id],
      supplierBillNo: `SB-${String((billNo += 1))}`,
      supplierBillDate: '2026-12-07',
      documentDate: '2026-12-07',
      lines: [
        {
          itemId: co.steel.id,
          qty,
          rate: '100',
          gstRate: 18,
          goodsReceiptLineId: receipt.lines[0]?.id ?? null,
        },
      ],
      ...overrides,
    });
    const returnInput = (receipt: GoodsReceipt, qty: string) => ({
      goodsReceiptId: receipt.id,
      documentDate: '2026-12-08',
      reason: 'Damaged',
      lines: [{ goodsReceiptLineId: receipt.lines[0]?.id ?? '', qty }],
    });

    async function create(url: string, body: object, as: SignedInUser = co.admin) {
      const response = await as.browser.post(url, body);
      expectStatus(response, 201);
      return response.json<unknown>();
    }
    const createOrder = async (body: object = orderInput()): Promise<PurchaseOrder> =>
      purchaseOrderSchema.parse(await create(ORDERS, body));
    const createReceipt = async (body: object): Promise<GoodsReceipt> =>
      goodsReceiptSchema.parse(await create(RECEIPTS, body));
    const createBill = async (body: object): Promise<PurchaseBill> =>
      purchaseBillSchema.parse(await create(BILLS, body));
    const createReturn = async (body: object): Promise<PurchaseReturn> =>
      purchaseReturnSchema.parse(await create(RETURNS, body));

    const patch = (url: string, id: string, payload: object) =>
      co.admin.browser.request({ method: 'PATCH', url: `${url}/${id}`, payload });
    const readOrder = async (id: string) =>
      purchaseOrderSchema.parse((await co.admin.browser.get(`${ORDERS}/${id}`)).json());

    const auditsOf = (id: string) =>
      tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.companyId, co.companyId), eq(auditLog.entityId, id)));

    describe('purchase order', () => {
      it('is SENT with its number when saved, in one audit row', async () => {
        const order = await createOrder();
        expect(order).toMatchObject({ status: 'SENT', editable: true });
        expect(order.number).toMatch(/^POR-1226-\d{4}$/);
        expect(order.postedAt).not.toBeNull();
        const rows = await auditsOf(order.id);
        expect(rows.map((row) => row.action)).toEqual(['purchase.order.create']);
        expect(rows[0]?.changes).toMatchObject({
          number: { to: order.number },
          status: { to: 'SENT' },
        });
      });

      it('can be edited while SENT, keeping its number; the date stays in its month', async () => {
        const order = await createOrder();
        const saved = await patch(ORDERS, order.id, orderInput('12'));
        expectStatus(saved, 200);
        expect(purchaseOrderSchema.parse(saved.json())).toMatchObject({
          number: order.number,
          status: 'SENT',
          lines: [{ qty: '12.000' }],
        });
        const moved = await patch(
          ORDERS,
          order.id,
          orderInput('12', { documentDate: '2027-01-02' }),
        );
        expect(moved.statusCode).toBe(400);
        expect(fieldsOf(moved).map((field) => field.path)).toEqual(['documentDate']);
      });

      it('is locked by a draft receipt, and free again when that draft is deleted', async () => {
        const order = await createOrder();
        await setPurchasePosting(co, { purchaseOrderPostingRequired: false });
        const draft = await createReceipt(receiptInput('4', order));
        expect(draft.status).toBe('DRAFT');
        expect((await readOrder(order.id)).editable).toBe(false);
        const refused = await patch(ORDERS, order.id, orderInput('12'));
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).message).toContain('A draft goods receipt');

        const removed = await co.admin.browser.request({
          method: 'DELETE',
          url: `${RECEIPTS}/${draft.id}`,
        });
        expect(removed.statusCode).toBeLessThan(300);
        expect((await readOrder(order.id)).editable).toBe(true);
      });

      it('is locked by a cancelled receipt and by a bill', async () => {
        const received = await createOrder();
        const receipt = await createReceipt(receiptInput('4', received));
        expectStatus(await co.admin.browser.post(`${RECEIPTS}/${receipt.id}/cancel`), 200);
        expect(await readOrder(received.id)).toMatchObject({ status: 'SENT', editable: false });
        expect((await patch(ORDERS, received.id, orderInput('12'))).statusCode).toBe(409);

        const billed = await createOrder();
        const free = await createReceipt(receiptInput('1', null));
        await createBill(billInput(free, '1', { purchaseOrderId: billed.id }));
        expect((await readOrder(billed.id)).editable).toBe(false);
      });

      it('is not editable once SENT when posting is required', async () => {
        const order = await createOrder();
        await setPurchasePosting(co);
        expect((await readOrder(order.id)).editable).toBe(false);
        expect((await patch(ORDERS, order.id, orderInput('12'))).statusCode).toBe(409);
      });

      it('an older draft is posted by an unchanged save', async () => {
        await setPurchasePosting(co);
        const draft = await createOrder();
        expect(draft).toMatchObject({ status: 'DRAFT', number: null, editable: true });
        await setPurchasePosting(co, ALL_OFF);
        const saved = await patch(ORDERS, draft.id, orderInput());
        expectStatus(saved, 200);
        expect(purchaseOrderSchema.parse(saved.json()).status).toBe('SENT');
        expect((await auditsOf(draft.id)).map((row) => row.action).sort()).toEqual([
          'purchase.order.create',
          'purchase.order.post',
        ]);
      });
    });

    describe('goods receipt', () => {
      it('adds its stock and the received quantity when saved, and is then never edited', async () => {
        const order = await createOrder();
        const before = Number(await steelOnHand());
        const receipt = await createReceipt(receiptInput('4', order));
        expect(receipt.status).toBe('POSTED');
        expect(receipt.number).toMatch(/^GRN-1226-\d{4}$/);
        expect(Number(await steelOnHand())).toBe(before + 4);
        expect(await readOrder(order.id)).toMatchObject({
          status: 'PARTLY_RECEIVED',
          lines: [{ receivedQty: '4.000', pendingQty: '6.000' }],
        });
        expect((await auditsOf(receipt.id)).map((row) => row.action)).toEqual([
          'purchase.receipt.create',
        ]);
        expect((await patch(RECEIPTS, receipt.id, receiptInput('5', order))).statusCode).toBe(409);
      });

      it('two saved at once can never over-receive the order', async () => {
        const order = await createOrder();
        const answers = await Promise.all([
          co.admin.browser.post(RECEIPTS, receiptInput('7', order)),
          co.admin.browser.post(RECEIPTS, receiptInput('7', order)),
        ]);
        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 400]);
        expect((await readOrder(order.id)).lines[0]?.receivedQty).toBe('7.000');
        const saved = await tdb.db
          .select()
          .from(goodsReceipts)
          .where(eq(goodsReceipts.purchaseOrderId, order.id));
        expect(saved).toHaveLength(1);
      });

      it('an older draft is posted by a changed save, with the new quantity', async () => {
        await setPurchasePosting(co);
        const draft = await createReceipt(receiptInput('2', null));
        await setPurchasePosting(co, ALL_OFF);
        const before = Number(await steelOnHand());
        const saved = await patch(RECEIPTS, draft.id, receiptInput('3', null));
        expectStatus(saved, 200);
        expect(goodsReceiptSchema.parse(saved.json()).status).toBe('POSTED');
        expect(Number(await steelOnHand())).toBe(before + 3);
      });

      it('needs only the create permission; Post itself stays refused', async () => {
        await setPurchasePosting(co);
        const draft = await createReceipt(receiptInput('1', null));
        await setPurchasePosting(co, ALL_OFF);
        await addRole(co.admin, 'Receiver', ['purchase.receipt.view', 'purchase.receipt.create']);
        const receiver = await signInWithRole(app, co.admin, 'Receiver');
        const saved = goodsReceiptSchema.parse(
          await create(RECEIPTS, receiptInput('1', null), receiver),
        );
        expect(saved.status).toBe('POSTED');
        const post = await receiver.browser.post(`${RECEIPTS}/${draft.id}/post`);
        expect(post.statusCode).toBe(403);
      });
    });

    describe('purchase bill', () => {
      it('is POSTED with its number when saved, and is then never edited', async () => {
        const receipt = await createReceipt(receiptInput('5', null));
        const bill = await createBill(billInput(receipt, '5'));
        expect(bill).toMatchObject({ status: 'POSTED', balance: '590.00' });
        expect(bill.number).toMatch(/^PBL-1226-\d{4}$/);
        const rows = await auditsOf(bill.id);
        expect(rows.map((row) => row.action)).toEqual(['purchase.bill.create']);
        expect(rows[0]?.changes).toMatchObject({
          number: { to: bill.number },
          status: { to: 'POSTED' },
        });
        expect((await patch(BILLS, bill.id, billInput(receipt, '4'))).statusCode).toBe(409);
      });

      it('two saved at once can never over-bill a receipt line', async () => {
        const receipt = await createReceipt(receiptInput('5', null));
        const answers = await Promise.all([
          co.admin.browser.post(BILLS, billInput(receipt, '4')),
          co.admin.browser.post(BILLS, billInput(receipt, '4')),
        ]);
        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 400]);
      });
    });

    describe('purchase return', () => {
      it('takes its stock out when saved, and is then never edited', async () => {
        const receipt = await createReceipt(receiptInput('5', null));
        const before = Number(await steelOnHand());
        const saved = await createReturn(returnInput(receipt, '2'));
        expect(saved.status).toBe('POSTED');
        expect(saved.number).toMatch(/^PRT-1226-\d{4}$/);
        expect(Number(await steelOnHand())).toBe(before - 2);
        expect((await patch(RETURNS, saved.id, returnInput(receipt, '1'))).statusCode).toBe(409);
      });

      it('two saved at once can never return more than was received', async () => {
        const receipt = await createReceipt(receiptInput('5', null));
        const answers = await Promise.all([
          co.admin.browser.post(RETURNS, returnInput(receipt, '4')),
          co.admin.browser.post(RETURNS, returnInput(receipt, '4')),
        ]);
        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 400]);
      });

      it('is refused, leaving nothing behind, when the stock is no longer there', async () => {
        const store = await addWarehouse(co, 'EMPTY');
        const receipt = await createReceipt(receiptInput('5', null, { warehouseId: store.id }));
        const other = await addWarehouse(co, 'OTHER');
        const moved = stockTransferSchema.parse(
          await create('/api/inventory/stock-transfers', {
            fromWarehouseId: store.id,
            toWarehouseId: other.id,
            documentDate: '2026-12-07',
            lines: [{ itemId: co.steel.id, qty: '5' }],
          }),
        );
        expectStatus(
          await co.admin.browser.post(`/api/inventory/stock-transfers/${moved.id}/post`),
          200,
        );
        expect(await steelOnHand(store.id)).toBe('0.000');

        const refused = await co.admin.browser.post(RETURNS, returnInput(receipt, '2'));
        expect(refused.statusCode).toBe(422);
        expect(errorOf(refused).code).toBe('insufficient_stock');
        const left = await tdb.db
          .select()
          .from(purchaseReturns)
          .where(eq(purchaseReturns.goodsReceiptId, receipt.id));
        expect(left).toEqual([]);
      });
    });
  },
);

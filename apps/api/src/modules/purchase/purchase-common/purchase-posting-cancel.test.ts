/**
 * Goods receipts and purchase returns posted by saving (the company does not require posting), then
 * cancelled: stock goes exactly back, the first ledger rows stay and the opposite rows carry the
 * original posting date. `balanceDrift` is checked after every test.
 */
import {
  goodsReceiptListResponseSchema,
  goodsReceiptSchema,
  purchaseReturnSchema,
  type GoodsReceipt,
} from '@erp/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  addWarehouse,
  errorOf,
  expectStatus,
  onHand,
  setPurchasePosting,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from './test-support.js';

const RECEIPTS = '/api/purchase/receipts';
const RETURNS = '/api/purchase/returns';

describe.skipIf(testDatabaseUrl() === null)(
  'posted by saving, then cancelled (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: PurchaseCompany;
    let otherWarehouseId: string;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpPurchaseCompany(app, tdb.db, 'Post On Save Co');
      otherWarehouseId = (await addWarehouse(co, 'OTHER')).id;
      await setPurchasePosting(co, {
        goodsReceiptPostingRequired: false,
        purchaseReturnPostingRequired: false,
      });
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const steel = (warehouseId = co.warehouse.id) => onHand(tdb.db, co, co.steel.id, warehouseId);

    /** Saves a receipt, which posts it. */
    async function receive(qty: string): Promise<GoodsReceipt> {
      const response = await co.admin.browser.post(RECEIPTS, {
        supplierId: co.supplierMh.id,
        documentDate: '2026-12-06',
        warehouseId: co.warehouse.id,
        lines: [{ itemId: co.steel.id, qty }],
      });
      expectStatus(response, 201);
      const receipt = goodsReceiptSchema.parse(response.json());
      expect(receipt.status).toBe('POSTED');
      return receipt;
    }

    /** Saves a return of the receipt's line, which posts it. */
    async function sendBack(receipt: GoodsReceipt, qty: string) {
      const response = await co.admin.browser.post(RETURNS, {
        goodsReceiptId: receipt.id,
        documentDate: '2026-12-08',
        lines: [{ goodsReceiptLineId: receipt.lines[0]?.id, qty }],
      });
      expectStatus(response, 201);
      const saved = purchaseReturnSchema.parse(response.json());
      expect(saved.status).toBe('POSTED');
      return saved;
    }

    const ledgerOf = (documentId: string) =>
      tdb.db
        .select({
          warehouseId: stockLedger.warehouseId,
          qtyIn: stockLedger.qtyIn,
          qtyOut: stockLedger.qtyOut,
          postingDate: stockLedger.postingDate,
        })
        .from(stockLedger)
        .where(eq(stockLedger.documentId, documentId))
        .orderBy(asc(stockLedger.qtyOut));

    const returnable = async () =>
      goodsReceiptListResponseSchema
        .parse((await co.admin.browser.get(`${RECEIPTS}?returnable=true`)).json())
        .items.map((row) => row.id);

    it('goods receipt: 0 → 12.5 on save, 0 again on cancel', async () => {
      expect(await steel()).toBe('0.000');
      const receipt = await receive('12.5');
      expect(await steel()).toBe('12.500');
      const added = {
        warehouseId: co.warehouse.id,
        qtyIn: '12.500',
        qtyOut: '0.000',
        postingDate: '2026-12-06',
      };
      expect(await ledgerOf(receipt.id)).toEqual([added]);

      const cancelled = await co.admin.browser.post(`${RECEIPTS}/${receipt.id}/cancel`);
      expectStatus(cancelled, 200);
      expect(goodsReceiptSchema.parse(cancelled.json())).toMatchObject({
        status: 'CANCELLED',
        number: receipt.number,
      });
      expect(await steel()).toBe('0.000');
      expect(await steel(otherWarehouseId)).toBe('0.000');
      expect(await ledgerOf(receipt.id)).toEqual([
        added,
        { ...added, qtyIn: '0.000', qtyOut: '12.500' },
      ]);
    });

    it('purchase return: 100 → 60 on save, 100 again on cancel; the receipt is offered again', async () => {
      const receipt = await receive('100');
      const saved = await sendBack(receipt, '40');
      expect(await steel()).toBe('60.000');
      const removed = {
        warehouseId: co.warehouse.id,
        qtyIn: '0.000',
        qtyOut: '40.000',
        postingDate: '2026-12-08',
      };
      expect(await ledgerOf(saved.id)).toEqual([removed]);
      const rest = await sendBack(receipt, '60');
      expect(await steel()).toBe('0.000');
      expect(await returnable()).toEqual([]);

      expectStatus(await co.admin.browser.post(`${RETURNS}/${rest.id}/cancel`), 200);
      expect(await steel()).toBe('60.000');
      const cancelled = await co.admin.browser.post(`${RETURNS}/${saved.id}/cancel`);
      expectStatus(cancelled, 200);
      expect(purchaseReturnSchema.parse(cancelled.json())).toMatchObject({
        status: 'CANCELLED',
        number: saved.number,
      });
      expect(await steel()).toBe('100.000');
      expect(await steel(otherWarehouseId)).toBe('0.000');
      expect(await ledgerOf(saved.id)).toEqual([
        { ...removed, qtyIn: '40.000', qtyOut: '0.000' },
        removed,
      ]);
      expect(await returnable()).toEqual([receipt.id]);
      expectStatus(await co.admin.browser.post(`${RECEIPTS}/${receipt.id}/cancel`), 200);
      expect(await steel()).toBe('0.000');
    });

    it('goods receipt: cancel is refused once some of its stock was used, nothing changes', async () => {
      const receipt = await receive('10');
      const draft = await co.admin.browser.post('/api/inventory/adjustments', {
        documentDate: '2026-12-07',
        warehouseId: co.warehouse.id,
        reason: 'DAMAGE',
        lines: [{ itemId: co.steel.id, qty: '0.001', direction: 'OUT' }],
      });
      expectStatus(draft, 201);
      const { id } = draft.json<{ id: string }>();
      expectStatus(await co.admin.browser.post(`/api/inventory/adjustments/${id}/post`), 200);

      const refused = await co.admin.browser.post(`${RECEIPTS}/${receipt.id}/cancel`);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).code).toBe('insufficient_stock');
      expect(await steel()).toBe('9.999');
      expect(await ledgerOf(receipt.id)).toHaveLength(1);
      const after = await co.admin.browser.get(`${RECEIPTS}/${receipt.id}`);
      expect(goodsReceiptSchema.parse(after.json()).status).toBe('POSTED');
    });
  },
);

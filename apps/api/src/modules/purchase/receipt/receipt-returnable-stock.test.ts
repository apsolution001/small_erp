/**
 * `returnable=true` on the goods receipt list looks at stock too: a receipt is offered only when a
 * line with something left to return has its item in stock in the receipt's warehouse (any bin).
 * Goods issued, moved to another warehouse, or left in another company never count; the total, the
 * pages and the Excel export match the list. What is left to return per receipt, without stock, is
 * in `receipt-returnable-list.test.ts`.
 */
import {
  goodsReceiptListResponseSchema,
  stockAdjustmentSchema,
  stockTransferSchema,
  warehouseSchema,
  type GoodsReceipt,
  type Item,
  type Warehouse,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { balanceDrift, seedBin } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { stockBalances } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  act,
  GOODS_RECEIPT,
  posted,
  PURCHASE_RETURN,
  type DocumentApi,
} from '../../documents/second-unit.test-support.js';
import {
  addItem,
  addWarehouse,
  expectStatus,
  onHand,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

const ADJUSTMENT = { url: '/api/inventory/adjustments', schema: stockAdjustmentSchema };
const TRANSFER = { url: '/api/inventory/stock-transfers', schema: stockTransferSchema };

interface Line {
  item: Item;
  qty: string;
  binId?: string;
}

describe.skipIf(testDatabaseUrl() === null)(
  'returnable goods receipts and stock (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let co: PurchaseCompany;
    let other: PurchaseCompany;
    let yard: Warehouse;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      co = await setUpPurchaseCompany(app, tdb.db, 'Returnable Stock Co');
      other = await setUpPurchaseCompany(app, tdb.db, 'Other Returnable Stock Co');
      yard = await addWarehouse(co, 'YARD');
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, co.companyId)).toEqual([]);
      expect(await balanceDrift(tdb.db, other.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A new KG item, so no other test's stock counts for it. */
    function newItem(as = co): Promise<Item> {
      itemNo += 1;
      return addItem(as, `RS-${String(itemNo)}`, as.steel);
    }

    const lineBody = ({ item, qty, binId }: Line) => ({
      itemId: item.id,
      qty,
      binId: binId ?? null,
    });

    const received = (lines: Line[], warehouse = co.warehouse, as = co, day = '06') =>
      posted(as, GOODS_RECEIPT, {
        supplierId: as.supplierMh.id,
        documentDate: `2026-12-${day}`,
        warehouseId: warehouse.id,
        lines: lines.map(lineBody),
      });

    /** Takes goods out of stock without a return. */
    const issued = (line: Line, warehouse = co.warehouse, as = co) =>
      posted(as, ADJUSTMENT, {
        documentDate: '2026-12-10',
        warehouseId: warehouse.id,
        reason: 'DAMAGE',
        lines: [{ ...lineBody(line), direction: 'OUT' }],
      });

    const moved = (
      item: Item,
      qty: string,
      from: Warehouse,
      to: Warehouse,
      bins: { fromBinId?: string; toBinId?: string } = {},
    ) =>
      posted(co, TRANSFER, {
        documentDate: '2026-12-10',
        fromWarehouseId: from.id,
        toWarehouseId: to.id,
        lines: [{ itemId: item.id, qty, ...bins }],
      });

    const giveBack = (grn: GoodsReceipt, index: number, qty: string, binId: string | null = null) =>
      posted(co, PURCHASE_RETURN, {
        goodsReceiptId: grn.id,
        documentDate: '2026-12-12',
        lines: [{ goodsReceiptLineId: grn.lines[index]?.id, qty, binId }],
      });

    async function list(as = co, query = '') {
      const response = await as.admin.browser.get(
        `${GOODS_RECEIPT.url}?returnable=true&sort=documentDate&pageSize=100${query}`,
      );
      expectStatus(response, 200);
      const { items, total } = goodsReceiptListResponseSchema.parse(response.json());
      expect(items.length).toBe(total);
      return items.map((row) => row.id);
    }

    const isListed = async (grn: GoodsReceipt) => (await list()).includes(grn.id);

    const cancel = (doc: DocumentApi<unknown>, id: string) => act(co, doc, id, 'cancel');

    it('hides a receipt whose goods were all issued; a cancelled issue shows it again', async () => {
      const item = await newItem();
      const grn = await received([{ item, qty: '10' }]);
      expect(await isListed(grn)).toBe(true);
      await issued({ item, qty: '9.999' });
      expect(await isListed(grn)).toBe(true);
      const last = await issued({ item, qty: '0.001' });
      expect(await onHand(tdb.db, co, item.id, co.warehouse.id)).toBe('0.000');
      expect(await isListed(grn)).toBe(false);
      await cancel(ADJUSTMENT, last.id);
      expect(await isListed(grn)).toBe(true);
    });

    it('hides a receipt whose goods moved to another warehouse, until they come back', async () => {
      const item = await newItem();
      const grn = await received([{ item, qty: '10' }]);
      const move = await moved(item, '10', co.warehouse, yard);
      expect(await onHand(tdb.db, co, item.id, yard.id)).toBe('10.000');
      expect(await isListed(grn)).toBe(false);
      await cancel(TRANSFER, move.id);
      expect(await isListed(grn)).toBe(true);
    });

    it('stock received into another warehouse shows that receipt only', async () => {
      const item = await newItem();
      const inMain = await received([{ item, qty: '10' }]);
      await issued({ item, qty: '10' });
      const inYard = await received([{ item, qty: '5' }], yard);
      expect(await isListed(inMain)).toBe(false);
      expect(await isListed(inYard)).toBe(true);
    });

    it('the line left to return must be the one in stock', async () => {
      const rod = await newItem();
      const plate = await newItem();
      const grn = await received([
        { item: rod, qty: '10' },
        { item: plate, qty: '4' },
      ]);
      // Rod: fully returned, but in stock from another receipt. Plate: not returned, used up.
      const more = await received([{ item: rod, qty: '7' }]);
      const back = await giveBack(grn, 0, '10');
      expect(await isListed(grn)).toBe(true);
      const used = await issued({ item: plate, qty: '4' });
      expect(await onHand(tdb.db, co, rod.id, co.warehouse.id)).toBe('7.000');
      expect(await isListed(grn)).toBe(false);
      expect(await isListed(more)).toBe(true);

      await cancel(ADJUSTMENT, used.id);
      expect(await isListed(grn)).toBe(true);
      await issued({ item: plate, qty: '4' });
      await cancel(PURCHASE_RETURN, back.id);
      expect(await isListed(grn)).toBe(true);
    });

    it('stock in another bin of the same warehouse counts, and can be returned from there', async () => {
      const response = await co.admin.browser.post('/api/masters/warehouses', {
        code: 'BINS',
        name: 'Bin Store',
        usesBins: true,
      });
      expectStatus(response, 201);
      const store = warehouseSchema.parse(response.json());
      const bin = (code: string) => seedBin(tdb.db, co, { warehouseId: store.id, code });
      const [binA, binB] = [await bin('A-01'), await bin('B-01')];
      const item = await newItem();
      const grn = await received([{ item, qty: '10', binId: binA }], store);
      await moved(item, '10', store, store, { fromBinId: binA, toBinId: binB });
      expect(await isListed(grn)).toBe(true);

      expect((await giveBack(grn, 0, '3', binB)).status).toBe('POSTED');
      expect(await isListed(grn)).toBe(true);
      // 7 are left to return, but none of them is in stock any more.
      await issued({ item, qty: '7', binId: binB }, store);
      expect(await isListed(grn)).toBe(false);
    });

    it("another company's stock never counts", async () => {
      const mine = await newItem();
      const theirs = await newItem(other);
      const grn = await received([{ item: mine, qty: '10' }]);
      const theirGrn = await received([{ item: theirs, qty: '10' }], other.warehouse, other);
      await issued({ item: mine, qty: '10' });
      expect(await isListed(grn)).toBe(false);
      expect(await list(other)).toEqual([theirGrn.id]);
      // Even a stock row of theirs that names this item and warehouse is not ours.
      const forged = { companyId: other.companyId, itemId: mine.id, warehouseId: co.warehouse.id };
      await tdb.db.insert(stockBalances).values({ ...forged, qty: '5' });
      expect(await isListed(grn)).toBe(false);
      await tdb.db
        .delete(stockBalances)
        .where(
          and(eq(stockBalances.companyId, other.companyId), eq(stockBalances.itemId, mine.id)),
        );
      await issued({ item: theirs, qty: '10' }, other.warehouse, other);
      expect(await list(other)).toEqual([]);
    });

    it('total, pages and export match the list', async () => {
      const count = await setUpPurchaseCompany(app, tdb.db, 'Returnable Count Co');
      const shown: GoodsReceipt[] = [];
      for (const day of ['01', '02', '03', '04', '05']) {
        const item = await newItem(count);
        const grn = await received([{ item, qty: '10' }], count.warehouse, count, day);
        if (day === '02' || day === '04') {
          await issued({ item, qty: '10' }, count.warehouse, count);
        } else {
          shown.push(grn);
        }
      }
      const ids = shown.map((grn) => grn.id);
      expect(await list(count)).toEqual(ids);

      const url = `${GOODS_RECEIPT.url}?returnable=true&sort=documentDate&pageSize=2&page=2`;
      const page = goodsReceiptListResponseSchema.parse(
        (await count.admin.browser.get(url)).json(),
      );
      expect({ ids: page.items.map((row) => row.id), total: page.total }).toEqual({
        ids: ids.slice(2),
        total: 3,
      });

      const exported = async (query: string) => {
        const response = await count.admin.browser.get(
          `${GOODS_RECEIPT.url}/export?sort=documentDate${query}`,
        );
        expectStatus(response, 200);
        const [, ...rows] = await readXlsxRows(response.rawPayload);
        return rows.map((row) => row[0]);
      };
      expect(await exported('&returnable=true')).toEqual(shown.map((grn) => grn.number));
      expect(await exported('')).toHaveLength(5);
      expect(await balanceDrift(tdb.db, count.companyId)).toEqual([]);
    });
  },
);

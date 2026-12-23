/**
 * Goods receipts entered in boxes of 12: the stock ledger and the order's received quantity move
 * in pieces, cancel reverses exactly that, the pending limit counts pieces whatever unit is used,
 * and a box on the order stays the same box on its receipts. `balanceDrift` after every test.
 */
import { randomUUID } from 'node:crypto';
import {
  goodsReceiptReturnableSchema,
  purchaseOrderPendingSchema,
  type Item,
  type PurchaseOrder,
  type Uom,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { postStock } from '../../../core/stock/stock.service.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  act,
  addBoxedItem,
  addUnit,
  create,
  fetched,
  first,
  GOODS_RECEIPT,
  ledgerOf,
  posted,
  priced,
  PURCHASE_ORDER,
  quantity,
  read,
  removeSecondUnit,
  setFactor,
  tryAct,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  errorOf,
  fieldsOf,
  onHand,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'goods receipts in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: PurchaseCompany;
    let box: Uom;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpPurchaseCompany(app, tdb.db, 'GRN Boxes A');
      box = await addUnit(a, 'BOX', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A fresh item (1 BOX = 12 NOS), so the stock of one test never meets another's. */
    const newItem = () => {
      itemNo += 1;
      return addBoxedItem(a, `G-${String(itemNo)}`, box);
    };
    const stock = (item: Item) => onHand(tdb.db, a, item.id, a.warehouse.id);

    const receipt = (...lines: object[]) => ({
      supplierId: a.supplierMh.id,
      documentDate: '2026-12-06',
      warehouseId: a.warehouse.id,
      lines,
    });

    /** A receipt of `qty` against the order's first line: in boxes with `unit`, else pieces. */
    const against = (po: PurchaseOrder, item: Item, qty: string, unit?: Uom) => ({
      ...receipt({ ...quantity(item, qty, unit), purchaseOrderLineId: first(po.lines).id }),
      purchaseOrderId: po.id,
    });

    const sentOrder = (item: Item, qty: string, rate: string, unit?: Uom) =>
      posted(a, PURCHASE_ORDER, {
        supplierId: a.supplierMh.id,
        documentDate: '2026-12-05',
        lines: [priced(item, qty, rate, unit)],
      });

    const pendingOf = async (po: PurchaseOrder) =>
      (await fetched(a, `${PURCHASE_ORDER.url}/${po.id}/pending`, purchaseOrderPendingSchema))
        .lines;

    it('2 BOX puts 24 pieces into the ledger; cancel takes exactly 24 out again', async () => {
      const item = await newItem();
      const draft = await create(a, GOODS_RECEIPT, receipt(quantity(item, '2', box)));
      expect(first(draft.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
      });
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([]);

      await act(a, GOODS_RECEIPT, draft.id, 'post');
      const received = { itemId: item.id, qtyIn: '24.000', qtyOut: '0.000' };
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([received]);
      expect(await stock(item)).toBe('24.000');

      await act(a, GOODS_RECEIPT, draft.id, 'cancel');
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([
        received,
        { itemId: item.id, qtyIn: '0.000', qtyOut: '24.000' },
      ]);
      expect(await stock(item)).toBe('0.000');
    });

    it('cancel is refused, in pieces, when some of the stock was used', async () => {
      const item = await newItem();
      const grn = await posted(a, GOODS_RECEIPT, receipt(quantity(item, '2', box)));
      // Another document takes 3 pieces out (as a challan or adjustment would).
      await withTenant(tdb.db, a.companyId, (t) =>
        postStock(t, {
          documentType: 'stockAdjustment',
          documentId: randomUUID(),
          postingDate: '2026-12-07',
          userId: a.userId,
          lines: [{ itemId: item.id, warehouseId: a.warehouse.id, qty: '3', direction: 'OUT' }],
        }),
      );
      const refused = await tryAct(a, GOODS_RECEIPT, grn.id, 'cancel');
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused)).toMatchObject({
        code: 'insufficient_stock',
        message: `Only 21 NOS of ${item.name} in Main Store.`,
      });
      expect((await read(a, GOODS_RECEIPT, grn.id)).status).toBe('POSTED');
      expect(await ledgerOf(tdb.db, grn.id)).toHaveLength(1);
      expect(await stock(item)).toBe('21.000');
    });

    it('order of 1 BOX: 7 pieces, then 5; anything more is refused', async () => {
      const item = await newItem();
      const po = await sentOrder(item, '1', '120', box);
      await posted(a, GOODS_RECEIPT, against(po, item, '7'));
      expect((await read(a, PURCHASE_ORDER, po.id)).status).toBe('PARTLY_RECEIVED');
      expect(await pendingOf(po)).toEqual([
        expect.objectContaining({
          pendingQty: '5.000',
          ...unitOf(box, '12.000'),
          rate: '120.00',
        }),
      ]);

      for (const more of [against(po, item, '6'), against(po, item, '1', box)]) {
        expect(fieldsOf(await tryCreate(a, GOODS_RECEIPT, more))).toEqual([
          {
            path: 'lines.0.qty',
            code: 'over_receipt',
            message: `Only 5 NOS is still pending on purchase order ${po.number ?? ''}.`,
          },
        ]);
      }

      const last = await posted(a, GOODS_RECEIPT, against(po, item, '5'));
      const full = await read(a, PURCHASE_ORDER, po.id);
      expect(full.status).toBe('RECEIVED');
      expect(first(full.lines)).toMatchObject({ receivedQty: '12.000', pendingQty: '0.000' });
      expect(fieldsOf(await tryCreate(a, GOODS_RECEIPT, against(po, item, '1')))).toEqual([
        expect.objectContaining({ path: 'purchaseOrderId', code: 'not_receivable' }),
      ]);
      expect(await stock(item)).toBe('12.000');

      await act(a, GOODS_RECEIPT, last.id, 'cancel');
      expect(await pendingOf(po)).toMatchObject([{ pendingQty: '5.000' }]);
      expect(await stock(item)).toBe('7.000');
    });

    it('order in pieces, received in boxes; the limit is checked again when posting', async () => {
      const item = await newItem();
      const po = await sentOrder(item, '24', '10');
      const boxed = await create(a, GOODS_RECEIPT, against(po, item, '1', box));
      expect(first(boxed.lines)).toMatchObject({ qty: '12.000', ...unitOf(box, '12.000') });
      const pieces = await create(a, GOODS_RECEIPT, against(po, item, '13'));
      await act(a, GOODS_RECEIPT, boxed.id, 'post');

      const refused = await tryAct(a, GOODS_RECEIPT, pieces.id, 'post');
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).details).toMatchObject({
        lines: [{ path: 'lines.0.qty', pendingQty: '12.000', requestedQty: '13.000' }],
      });
      expect(await ledgerOf(tdb.db, pieces.id)).toEqual([]);
      expect(await stock(item)).toBe('12.000');
    });

    it('box of 12 becomes 10: receipts of the old order keep 12, a free receipt takes 10', async () => {
      const item = await newItem();
      const po = await sentOrder(item, '3', '120', box);
      await setFactor(a, item, '10');
      const kept = await posted(a, GOODS_RECEIPT, against(po, item, '2', box));
      expect(first(kept.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      const free = await create(a, GOODS_RECEIPT, receipt(quantity(item, '2', box)));
      expect(first(free.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });

      await removeSecondUnit(a, item);
      await posted(a, GOODS_RECEIPT, against(po, item, '1', box));
      expect((await read(a, PURCHASE_ORDER, po.id)).status).toBe('RECEIVED');
      expect(await stock(item)).toBe('36.000');
      expect(
        fieldsOf(await tryCreate(a, GOODS_RECEIPT, receipt(quantity(item, '1', box)))),
      ).toEqual([expect.objectContaining({ path: 'lines.0.uomId', code: 'unit_not_of_item' })]);
    });

    it('returnable lines answer pieces with the unit of the receipt line', async () => {
      const item = await newItem();
      const grn = await posted(a, GOODS_RECEIPT, receipt(quantity(item, '2', box)));
      const answer = await fetched(
        a,
        `${GOODS_RECEIPT.url}/${grn.id}/returnable`,
        goodsReceiptReturnableSchema,
      );
      const line = first(grn.lines);
      expect(answer.lines).toEqual([
        {
          goodsReceiptLineId: line.id,
          item: line.item,
          bin: null,
          returnableQty: '24.000',
          ...unitOf(box, '12.000'),
        },
      ]);
    });

    it('refuses a wrong unit and decimals of a box', async () => {
      const item = await newItem();
      const response = await tryCreate(
        a,
        GOODS_RECEIPT,
        receipt(quantity(item, '1', a.steel.uom), quantity(item, '0.5', box)),
      );
      expect(fieldsOf(response)).toEqual([
        {
          path: 'lines.0.uomId',
          code: 'unit_not_of_item',
          message: `This unit is not a unit of ${item.code}. Choose NOS or BOX.`,
        },
        { path: 'lines.1.qty', code: 'too_many_decimals', message: 'BOX allows no decimals.' },
      ]);
    });
  },
);

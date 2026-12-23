/**
 * Delivery challans entered in boxes of 12: the stock ledger and the order's delivered quantity
 * move in pieces, cancel reverses exactly that, a shortage is found and reported in pieces, and a
 * box on the order stays the same box on its challans. `balanceDrift` after every test.
 */
import {
  deliveryChallanReturnableSchema,
  salesOrderPendingSchema,
  type Item,
  type SalesOrder,
  type Uom,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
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
  DELIVERY_CHALLAN,
  fetched,
  first,
  ledgerOf,
  posted,
  priced,
  quantity,
  read,
  removeSecondUnit,
  SALES_ORDER,
  setFactor,
  tryAct,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  errorOf,
  fieldsOf,
  onHand,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'delivery challans in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let box: Uom;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpSalesCompany(app, tdb.db, 'Challan Boxes A');
      box = await addUnit(a, 'BOX', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A fresh item (1 BOX = 12 NOS) with `pieces` in the main warehouse. */
    async function stocked(pieces: string): Promise<Item> {
      itemNo += 1;
      const item = await addBoxedItem(a, `D-${String(itemNo)}`, box);
      await seedStock(tdb.db, a, item.id, a.warehouse.id, pieces);
      return item;
    }
    const stock = (item: Item) => onHand(tdb.db, a, item.id, a.warehouse.id);

    const challan = (...lines: object[]) => ({
      customerId: a.customerMh.id,
      documentDate: '2026-12-06',
      warehouseId: a.warehouse.id,
      lines,
    });

    /** A challan of `qty` against the order's first line: in boxes with `unit`, else pieces. */
    const against = (order: SalesOrder, item: Item, qty: string, unit?: Uom) => ({
      ...challan({ ...quantity(item, qty, unit), salesOrderLineId: first(order.lines).id }),
      salesOrderId: order.id,
    });

    const confirmedOrder = (item: Item, qty: string, rate: string, unit?: Uom) =>
      posted(a, SALES_ORDER, {
        customerId: a.customerMh.id,
        documentDate: '2026-12-05',
        lines: [priced(item, qty, rate, unit)],
      });

    const pendingOf = async (order: SalesOrder) =>
      (await fetched(a, `${SALES_ORDER.url}/${order.id}/pending`, salesOrderPendingSchema)).lines;

    it('2 BOX takes 24 pieces out of the ledger; cancel puts exactly 24 back', async () => {
      const item = await stocked('30');
      const draft = await create(a, DELIVERY_CHALLAN, challan(quantity(item, '2', box)));
      expect(first(draft.lines)).toMatchObject({
        qty: '24.000',
        enteredQty: '2.000',
        ...unitOf(box, '12.000'),
      });
      await act(a, DELIVERY_CHALLAN, draft.id, 'post');
      const out = { itemId: item.id, qtyIn: '0.000', qtyOut: '24.000' };
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([out]);
      expect(await stock(item)).toBe('6.000');

      await act(a, DELIVERY_CHALLAN, draft.id, 'cancel');
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([
        out,
        { itemId: item.id, qtyIn: '24.000', qtyOut: '0.000' },
      ]);
      expect(await stock(item)).toBe('30.000');
    });

    it('stock is short in pieces: 2 BOX of 12 out of 20; nothing is posted', async () => {
      const item = await stocked('20');
      const draft = await create(a, DELIVERY_CHALLAN, challan(quantity(item, '2', box)));
      const response = await tryAct(a, DELIVERY_CHALLAN, draft.id, 'post');
      expect(response.statusCode).toBe(422);
      expect(errorOf(response)).toMatchObject({
        code: 'insufficient_stock',
        message: `Only 20 NOS of ${item.name} in Main Store.`,
        details: {
          shortages: [{ itemCode: item.code, available: '20.000', requested: '24.000' }],
        },
      });
      expect(await read(a, DELIVERY_CHALLAN, draft.id)).toMatchObject({
        status: 'DRAFT',
        number: null,
      });
      expect(await ledgerOf(tdb.db, draft.id)).toEqual([]);
      expect(await stock(item)).toBe('20.000');
    });

    it('order of 1 BOX: 7 pieces, then 5; anything more is refused', async () => {
      const item = await stocked('100');
      const order = await confirmedOrder(item, '1', '120', box);
      await posted(a, DELIVERY_CHALLAN, against(order, item, '7'));
      expect((await read(a, SALES_ORDER, order.id)).status).toBe('PARTLY_DELIVERED');
      expect(await pendingOf(order)).toEqual([
        expect.objectContaining({
          pendingQty: '5.000',
          ...unitOf(box, '12.000'),
          rate: '120.00',
        }),
      ]);

      for (const more of [against(order, item, '6'), against(order, item, '1', box)]) {
        expect(fieldsOf(await tryCreate(a, DELIVERY_CHALLAN, more))).toEqual([
          {
            path: 'lines.0.qty',
            code: 'over_delivery',
            message: `Only 5 NOS is still pending on sales order ${order.number ?? ''}.`,
          },
        ]);
      }

      const last = await posted(a, DELIVERY_CHALLAN, against(order, item, '5'));
      const full = await read(a, SALES_ORDER, order.id);
      expect(full.status).toBe('DELIVERED');
      expect(first(full.lines)).toMatchObject({ deliveredQty: '12.000', pendingQty: '0.000' });
      expect(fieldsOf(await tryCreate(a, DELIVERY_CHALLAN, against(order, item, '1')))).toEqual([
        expect.objectContaining({ path: 'salesOrderId', code: 'not_deliverable' }),
      ]);
      expect(await stock(item)).toBe('88.000');

      await act(a, DELIVERY_CHALLAN, last.id, 'cancel');
      expect(await pendingOf(order)).toMatchObject([{ pendingQty: '5.000' }]);
      expect(await stock(item)).toBe('93.000');
    });

    it('order in pieces, delivered in boxes; a draft holds its pieces', async () => {
      const item = await stocked('100');
      const order = await confirmedOrder(item, '24', '10');
      const boxed = await create(a, DELIVERY_CHALLAN, against(order, item, '1', box));
      expect(first(boxed.lines)).toMatchObject({ qty: '12.000', ...unitOf(box, '12.000') });
      expect(await pendingOf(order)).toMatchObject([{ pendingQty: '12.000' }]);

      const refused = await tryCreate(a, DELIVERY_CHALLAN, against(order, item, '13'));
      expect(fieldsOf(refused)).toEqual([
        {
          path: 'lines.0.qty',
          code: 'over_delivery',
          message: `Only 12 NOS is left on sales order ${order.number ?? ''}: 12 NOS is already on other draft delivery challans.`,
        },
      ]);
      await act(a, DELIVERY_CHALLAN, boxed.id, 'post');
      expect(await stock(item)).toBe('88.000');
    });

    it('box of 12 becomes 10: challans of the old order keep 12, a free challan takes 10', async () => {
      const item = await stocked('100');
      const order = await confirmedOrder(item, '3', '120', box);
      await setFactor(a, item, '10');
      const kept = await posted(a, DELIVERY_CHALLAN, against(order, item, '2', box));
      expect(first(kept.lines)).toMatchObject({ qty: '24.000', uomFactor: '12.000' });
      const free = await create(a, DELIVERY_CHALLAN, challan(quantity(item, '2', box)));
      expect(first(free.lines)).toMatchObject({ qty: '20.000', uomFactor: '10.000' });

      await removeSecondUnit(a, item);
      await posted(a, DELIVERY_CHALLAN, against(order, item, '1', box));
      expect((await read(a, SALES_ORDER, order.id)).status).toBe('DELIVERED');
      expect(await stock(item)).toBe('64.000');
      expect(
        fieldsOf(await tryCreate(a, DELIVERY_CHALLAN, challan(quantity(item, '1', box)))),
      ).toEqual([expect.objectContaining({ path: 'lines.0.uomId', code: 'unit_not_of_item' })]);
    });

    it('returnable lines answer pieces with the unit of the challan line', async () => {
      const item = await stocked('24');
      const saved = await posted(a, DELIVERY_CHALLAN, challan(quantity(item, '2', box)));
      const answer = await fetched(
        a,
        `${DELIVERY_CHALLAN.url}/${saved.id}/returnable`,
        deliveryChallanReturnableSchema,
      );
      const line = first(saved.lines);
      expect(answer.lines).toEqual([
        {
          deliveryChallanLineId: line.id,
          item: line.item,
          bin: null,
          returnableQty: '24.000',
          ...unitOf(box, '12.000'),
        },
      ]);
    });

    it('refuses a wrong unit and decimals of a box', async () => {
      const item = await stocked('24');
      const response = await tryCreate(
        a,
        DELIVERY_CHALLAN,
        challan(quantity(item, '1', a.steel.uom), quantity(item, '0.5', box)),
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

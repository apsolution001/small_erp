/**
 * Sales returns in boxes of 12 and in pieces: stock and the challan's returned quantity move in
 * pieces, cancel reverses exactly, the returnable limit counts pieces, and a box on the challan
 * stays the same box on its return. `balanceDrift` after every test.
 */
import type { DeliveryChallan, Item, Uom } from '@erp/shared';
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
  first,
  ledgerOf,
  posted,
  quantity,
  read,
  removeSecondUnit,
  SALES_RETURN,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import {
  fieldsOf,
  onHand,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { challanLineReturnedQty } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'sales returns in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let box: Uom;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpSalesCompany(app, tdb.db, 'Sales Return Boxes A');
      box = await addUnit(a, 'BOX', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    /** A fresh item with 24 pieces, all of them delivered on one challan (2 BOX, or 24 NOS). */
    async function delivered(unit?: Uom): Promise<{ item: Item; challan: DeliveryChallan }> {
      itemNo += 1;
      const item = await addBoxedItem(a, `S-${String(itemNo)}`, box);
      await seedStock(tdb.db, a, item.id, a.warehouse.id, '24');
      const challan = await posted(a, DELIVERY_CHALLAN, {
        customerId: a.customerMh.id,
        documentDate: '2026-12-06',
        warehouseId: a.warehouse.id,
        lines: [quantity(item, unit ? '2' : '24', unit)],
      });
      return { item, challan };
    }
    const stock = (item: Item) => onHand(tdb.db, a, item.id, a.warehouse.id);
    const returnedQty = (challan: DeliveryChallan) =>
      challanLineReturnedQty(tdb.db, first(challan.lines).id);

    /** A return of `qty` of the challan's first line: in the unit `uomId`, else in pieces. */
    const returning = (challan: DeliveryChallan, qty: string, uomId?: string) => ({
      deliveryChallanId: challan.id,
      documentDate: '2026-12-08',
      lines: [{ deliveryChallanLineId: first(challan.lines).id, qty, ...(uomId ? { uomId } : {}) }],
    });

    it('2 BOX delivered: 1 BOX and 5 pieces come back; cancel reverses', async () => {
      const { item, challan } = await delivered(box);
      const boxed = await create(a, SALES_RETURN, returning(challan, '1', box.id));
      expect(first(boxed.lines)).toMatchObject({
        qty: '12.000',
        enteredQty: '1.000',
        ...unitOf(box, '12.000'),
      });
      await act(a, SALES_RETURN, boxed.id, 'post');
      const back = { itemId: item.id, qtyIn: '12.000', qtyOut: '0.000' };
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([back]);

      const pieces = await posted(a, SALES_RETURN, returning(challan, '5'));
      expect(first(pieces.lines)).toMatchObject({ qty: '5.000', ...unitOf(item.uom, '1.000') });
      expect(await returnedQty(challan)).toBe('17.000');
      expect(await stock(item)).toBe('17.000');

      await act(a, SALES_RETURN, boxed.id, 'cancel');
      expect(await ledgerOf(tdb.db, boxed.id)).toEqual([
        back,
        { itemId: item.id, qtyIn: '0.000', qtyOut: '12.000' },
      ]);
      expect(await returnedQty(challan)).toBe('5.000');
      expect(await stock(item)).toBe('5.000');
    });

    it('never more than delivered, counted in pieces over all lines', async () => {
      const { item, challan } = await delivered(box);
      await posted(a, SALES_RETURN, returning(challan, '17'));
      const issue = (index: number) => ({
        path: `lines.${String(index)}.qty`,
        code: 'exceeds_returnable',
        message: `Only 7 NOS of ${item.code} on ${challan.number ?? ''} can still be returned.`,
      });
      for (const over of [returning(challan, '1', box.id), returning(challan, '8')]) {
        expect(fieldsOf(await tryCreate(a, SALES_RETURN, over))).toEqual([issue(0)]);
      }
      const deliveryChallanLineId = first(challan.lines).id;
      const mixed = await tryCreate(a, SALES_RETURN, {
        ...returning(challan, '1'),
        lines: [
          { deliveryChallanLineId, qty: '1' },
          { deliveryChallanLineId, qty: '1', uomId: box.id },
        ],
      });
      expect(fieldsOf(mixed)).toEqual([issue(0), issue(1)]);
    });

    it('box of 12 becomes 10, then goes: returns of the old challan keep 12', async () => {
      const { item, challan } = await delivered(box);
      await setFactor(a, item, '10');
      const one = await posted(a, SALES_RETURN, returning(challan, '1', box.id));
      expect(first(one.lines)).toMatchObject({ qty: '12.000', uomFactor: '12.000' });
      await removeSecondUnit(a, item);
      await posted(a, SALES_RETURN, returning(challan, '1', box.id));
      expect(await stock(item)).toBe('24.000');
      expect((await read(a, DELIVERY_CHALLAN, challan.id)).lines).toMatchObject([
        { returnedQty: '24.000', ...unitOf(box, '12.000') },
      ]);
    });

    it('delivered in pieces, returned in boxes', async () => {
      const { item, challan } = await delivered();
      const saved = await posted(a, SALES_RETURN, returning(challan, '2', box.id));
      expect(first(saved.lines)).toMatchObject({ qty: '24.000', ...unitOf(box, '12.000') });
      expect(await stock(item)).toBe('24.000');
    });

    it('a refused unit or quantity is reported once, an unknown challan line on its own', async () => {
      const { item, challan } = await delivered(box);
      const other = await delivered(box);
      const deliveryChallanLineId = first(challan.lines).id;
      const response = await tryCreate(a, SALES_RETURN, {
        ...returning(challan, '1'),
        lines: [
          { deliveryChallanLineId, qty: '99', uomId: a.steel.uom.id },
          { deliveryChallanLineId, qty: '0.5', uomId: box.id },
          { deliveryChallanLineId: first(other.challan.lines).id, qty: '1', uomId: box.id },
        ],
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(fieldsOf(response)).toEqual([
        {
          path: 'lines.0.uomId',
          code: 'unit_not_of_item',
          message: `This unit is not a unit of ${item.code}. Choose NOS or BOX.`,
        },
        { path: 'lines.1.qty', code: 'too_many_decimals', message: 'BOX allows no decimals.' },
        expect.objectContaining({
          path: 'lines.2.deliveryChallanLineId',
          code: 'reference_not_found',
        }),
      ]);
    });
  },
);

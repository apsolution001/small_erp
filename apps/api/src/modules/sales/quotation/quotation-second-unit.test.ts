/**
 * Quotations entered in an item's second unit (NOS, 1 BOX = 12 NOS): boxes × the rate per box, the
 * size of the box kept on a saved quotation when the item changes, refused units and quantities.
 */
import type { Item, Uom } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  addBoxedItem,
  addUnit,
  create,
  edit,
  first,
  priced,
  QUOTATION,
  read,
  removeSecondUnit,
  setFactor,
  tryCreate,
  unitOf,
} from '../../documents/second-unit.test-support.js';
import { fieldsOf, setUpSalesCompany, type SalesCompany } from '../sales-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)(
  'quotations in a second unit (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SalesCompany;
    let b: SalesCompany;
    let box: Uom;
    let theirBox: Uom;
    let clip: Item;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      a = await setUpSalesCompany(app, tdb.db, 'Quotation Boxes A');
      b = await setUpSalesCompany(app, tdb.db, 'Quotation Boxes B');
      box = await addUnit(a, 'BOX', 0);
      theirBox = await addUnit(b, 'BOX', 0);
      clip = await addBoxedItem(a, 'CLIP', box);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const quotation = (...lines: object[]) => ({
      customerId: a.customerMh.id,
      documentDate: '2026-12-05',
      lines,
    });

    it('2 BOX at 120 and 24 NOS at 10 are both 24 NOS and 240.00', async () => {
      const saved = await create(
        a,
        QUOTATION,
        quotation(priced(clip, '2', '120', box), priced(clip, '24', '10')),
      );
      expect(saved).toMatchObject({ taxableTotal: '480.00', grandTotal: '566.40' });
      expect(saved.lines).toMatchObject([
        {
          qty: '24.000',
          enteredQty: '2.000',
          ...unitOf(box, '12.000'),
          rate: '120.00',
          taxableAmount: '240.00',
        },
        {
          qty: '24.000',
          enteredQty: '24.000',
          ...unitOf(clip.uom, '1.000'),
          rate: '10.00',
          taxableAmount: '240.00',
        },
      ]);
      expect(await read(a, QUOTATION, saved.id)).toEqual(saved);
      expect((await b.admin.browser.get(`${QUOTATION.url}/${saved.id}`)).statusCode).toBe(404);
    });

    it('box of 12 becomes 10, then goes: the saved quotation keeps 12, a new one does not', async () => {
      const nut = await addBoxedItem(a, 'NUT', box);
      const body = quotation(priced(nut, '2', '120', box));
      const old = await create(a, QUOTATION, body);
      await setFactor(a, nut, '10');
      expect(first((await create(a, QUOTATION, body)).lines)).toMatchObject({
        qty: '20.000',
        uomFactor: '10.000',
      });

      await removeSecondUnit(a, nut);
      const edited = await edit(a, QUOTATION, old.id, quotation(priced(nut, '3', '120', box)));
      expect(first(edited.lines)).toMatchObject({ qty: '36.000', ...unitOf(box, '12.000') });
      expect(fieldsOf(await tryCreate(a, QUOTATION, body))).toEqual([
        {
          path: 'lines.0.uomId',
          code: 'unit_not_of_item',
          message: 'This unit is not a unit of NUT. Choose NOS.',
        },
      ]);
    });

    it("refuses another item's unit, another company's unit, decimals and too much", async () => {
      const response = await tryCreate(
        a,
        QUOTATION,
        quotation(
          priced(clip, '1', '1', a.steel.uom),
          priced(clip, '1', '1', theirBox),
          priced(clip, '1.5', '1', box),
          priced(clip, '999999999999', '1', box),
        ),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((field) => [field.path, field.code])).toEqual([
        ['lines.0.uomId', 'unit_not_of_item'],
        ['lines.1.uomId', 'unit_not_of_item'],
        ['lines.2.qty', 'too_many_decimals'],
        ['lines.3.qty', 'quantity_too_large'],
      ]);
    });
  },
);

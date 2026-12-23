/**
 * Excel import and export of an item's second unit: the unit by its code, its size, the rules of
 * the item form, each error on its own column. The other item columns: item-import.test.ts.
 */
import { itemListResponseSchema } from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../core/export/test-support.js';
import { buildTestApp } from '../../core/testing.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { addUnit } from '../documents/second-unit.test-support.js';
import {
  deactivate,
  ITEMS_URL,
  setUpItemCompany,
  type ItemCompany,
} from '../masters/item/test-support.js';
import { expectStatus, imported, refused, xlsx, type Cell } from './test-support.js';

const UNIT = 'Second unit';
const SIZE = 'Main units in second unit';
const HEADER = ['Code', 'Name', 'Item type', 'Unit', 'GST rate', UNIT, SIZE];

describe.skipIf(testDatabaseUrl() === null)(
  'item second unit import (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: ItemCompany;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      a = await setUpItemCompany(app, 'Second Unit Import A');
      const b = await setUpItemCompany(app, 'Second Unit Import B');
      await addUnit(a, 'BOX', 0);
      await deactivate(a, 'uoms', (await addUnit(a, 'OLD', 0)).id);
      await addUnit(b, 'THEIRS', 0);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const sheet = (rows: Cell[][]) => xlsx('Items', [HEADER, ...rows]);

    async function itemsLike(q: string) {
      const response = await a.admin.browser.get(`${ITEMS_URL}?q=${q}&sort=code`);
      expectStatus(response, 200);
      return itemListResponseSchema.parse(response.json()).items;
    }

    it('imports the unit by its code in any case, and the export shows both columns', async () => {
      const file = await sheet([
        ['SU-1', 'Clip', 'RM', 'NOS', 18, 'box', 12],
        ['SU-2', 'Coil', 'RM', 'KG', 18, 'BOX', '12.5'],
        ['SU-3', 'No second unit', 'RM', 'NOS', 18, '', ''],
      ]);
      expect((await imported(a.admin, 'items', file)).imported).toBe(3);
      expect(await itemsLike('SU-')).toMatchObject([
        { uom: { code: 'NOS' }, secondUom: { code: 'BOX' }, secondUomFactor: '12.000' },
        { uom: { code: 'KG' }, secondUom: { code: 'BOX' }, secondUomFactor: '12.500' },
        { uom: { code: 'NOS' }, secondUom: null, secondUomFactor: null },
      ]);

      const exported = await a.admin.browser.get(`${ITEMS_URL}/export?q=SU-&sort=code`);
      expectStatus(exported, 200);
      const [header = [], ...rows] = await readXlsxRows(exported.rawPayload);
      const [unit, size] = [header.indexOf(UNIT), header.indexOf(SIZE)];
      expect(rows.map((row) => [row[unit], row[size]])).toEqual([
        ['BOX', '12'],
        ['BOX', '12.5'],
        ['', ''],
      ]);
    });

    it('applies the rules of the item form; one bad row imports nothing', async () => {
      const row = (code: string, unit: string, second: Cell, size: Cell): Cell[] => [
        code,
        `Item ${code}`,
        'RM',
        unit,
        18,
        second,
        size,
      ];
      const file = await sheet([
        row('BAD-1', 'NOS', 'BOX', ''),
        row('BAD-2', 'NOS', '', 12),
        row('BAD-3', 'NOS', 'NOS', 12),
        row('BAD-4', 'NOS', 'BOX', '12.5'),
        row('BAD-5', 'NOS', 'BOX', 0),
        row('BAD-6', 'NOS', 'CRATE', 12),
        // A unit of the other company only.
        row('BAD-7', 'NOS', 'THEIRS', 12),
        row('BAD-8', 'NOS', 'OLD', 12),
        // Both units unusable: each on its own column, and not "the same unit twice".
        row('BAD-9', 'NOPE', 'NOPE', 12),
        row('BAD-10', 'NOS', 'BOX', 12),
      ]);
      const notFound = (code: string) =>
        `Unit ${code} was not found. Check the spelling, or add it under Units first.`;
      expect((await refused(a.admin, 'items', file)).errors).toEqual([
        { row: 2, column: SIZE, message: 'Enter how many main units the second unit holds.' },
        { row: 3, column: UNIT, message: 'Choose the second unit.' },
        { row: 4, column: UNIT, message: 'Choose a unit other than the main unit.' },
        { row: 5, column: SIZE, message: 'NOS allows no decimals.' },
        { row: 6, column: SIZE, message: 'Enter a number above 0.' },
        { row: 7, column: UNIT, message: notFound('CRATE') },
        { row: 8, column: UNIT, message: notFound('THEIRS') },
        {
          row: 9,
          column: UNIT,
          message: 'Unit OLD is inactive. Activate it or use an active one.',
        },
        { row: 10, column: 'Unit', message: notFound('NOPE') },
        { row: 10, column: UNIT, message: notFound('NOPE') },
      ]);
      expect(await itemsLike('BAD-')).toEqual([]);
    });
  },
);

/**
 * Excel import and export of the item fields added on 2026-12-23: tax type, minimum order,
 * default supplier and warehouse, brand, part number and barcode. Files made from the older
 * template (without those columns) still import. The general import rules: excel-import.test.ts.
 */
import { itemListResponseSchema, type Item } from '@erp/shared';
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
import {
  addSupplier,
  addWarehouse,
  createItem,
  deactivate,
  ITEMS_URL,
  setUpItemCompany,
  type ItemCompany,
} from '../masters/item/test-support.js';
import { expectStatus, imported, preview, refused, xlsx, type Cell } from './test-support.js';

const REQUIRED = ['Code', 'Name', 'Item type', 'Unit', 'GST rate'];

describe.skipIf(testDatabaseUrl() === null)('item import (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: ItemCompany;
  let b: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'Item Import A');
    b = await setUpItemCompany(app, 'Item Import B');
    await addSupplier(a, 'SUP-A');
    await addWarehouse(a, 'WH-A');
    await deactivate(a, 'warehouses', (await addWarehouse(a, 'WH-OFF')).id);
    await addSupplier(b, 'SUP-B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function itemsLike(q: string): Promise<Item[]> {
    const response = await a.admin.browser.get(`${ITEMS_URL}?q=${encodeURIComponent(q)}`);
    expectStatus(response, 200);
    return itemListResponseSchema.parse(response.json()).items;
  }

  /** An Items sheet: the required columns plus `extra` ones. */
  const sheet = (extra: string[], rows: Cell[][]) =>
    xlsx('Items', [[...REQUIRED, ...extra], ...rows]);

  it('imports every new column, and the export shows them again', async () => {
    const file = await sheet(
      [
        'Tax type',
        'Reorder level',
        'Minimum order quantity',
        'Default supplier',
        'Default warehouse',
        'Brand',
        'Part number',
        'Barcode',
      ],
      [
        ['NEW-1', 'Rod', 'RM', 'KG', 40, '', 10, '25.5', 'sup-a', 'wh-a', 'Tata', 'RB-12', 'Bar-1'],
        ['NEW-2', 'Salt', 'RM', 'KG', 0, 'nil-rated', '', '', '', '', '', '', 8901234567894],
      ],
    );
    expect((await imported(a.admin, 'items', file)).imported).toBe(2);

    expect(await itemsLike('NEW-')).toMatchObject([
      {
        code: 'NEW-1',
        gstRate: 40,
        taxType: 'TAXABLE',
        reorderLevel: '10.000',
        minOrderQty: '25.500',
        defaultSupplier: { code: 'SUP-A' },
        defaultWarehouse: { code: 'WH-A' },
        brand: 'Tata',
        partNumber: 'RB-12',
        barcode: 'Bar-1',
      },
      {
        code: 'NEW-2',
        gstRate: 0,
        taxType: 'NIL_RATED',
        minOrderQty: '0.000',
        defaultSupplier: null,
        defaultWarehouse: null,
        brand: null,
        partNumber: null,
        barcode: '8901234567894',
      },
    ]);

    const exported = await a.admin.browser.get(`${ITEMS_URL}/export?q=NEW-&sort=code`);
    expectStatus(exported, 200);
    const [header = [], ...rows] = await readXlsxRows(exported.rawPayload);
    const first = header.indexOf('Tax type');
    const shown = rows.map((row) =>
      Object.fromEntries(header.slice(first, -2).map((name, i) => [name, row[first + i]])),
    );
    expect(shown).toEqual([
      {
        'Tax type': 'Taxable',
        'Sale price': '0',
        'Purchase price': '0',
        'Reorder level': '10',
        'Maximum stock level': '0',
        'Minimum order quantity': '25.5',
        'Default supplier': 'SUP-A',
        'Delivery days from supplier': '0',
        'Default warehouse': 'WH-A',
        Brand: 'Tata',
        'Part number': 'RB-12',
        'Size / specification': '',
        'Material grade': '',
        'Weight per unit (kg)': '0',
        Barcode: 'Bar-1',
      },
      {
        'Tax type': 'Nil-rated',
        'Sale price': '0',
        'Purchase price': '0',
        'Reorder level': '0',
        'Maximum stock level': '0',
        'Minimum order quantity': '0',
        'Default supplier': '',
        'Delivery days from supplier': '0',
        'Default warehouse': '',
        Brand: '',
        'Part number': '',
        'Size / specification': '',
        'Material grade': '',
        'Weight per unit (kg)': '0',
        Barcode: '8901234567894',
      },
    ]);
  });

  it('a file from the older template, without the new columns, still imports', async () => {
    const file = await xlsx('Items', [
      [
        'Code *',
        'Name *',
        'Item type *',
        'Unit *',
        'HSN code',
        'GST rate *',
        'Sale price',
        'Purchase price',
        'Reorder level',
        'Description',
      ],
      ['OLD-1', 'Old template', 'RM', 'NOS', '7318', 18, 12.5, 9, 5, 'From an old file'],
    ]);
    expect((await imported(a.admin, 'items', file)).imported).toBe(1);
    expect(await itemsLike('OLD-1')).toMatchObject([
      {
        hsnCode: '7318',
        salePrice: '12.50',
        reorderLevel: '5.000',
        description: 'From an old file',
        taxType: 'TAXABLE',
        minOrderQty: '0.000',
        defaultSupplier: null,
        defaultWarehouse: null,
        brand: null,
        partNumber: null,
        barcode: null,
      },
    ]);
  });

  it('applies the rules of the item form, each error on its own column', async () => {
    const file = await sheet(
      [
        'Tax type',
        'Reorder level',
        'Minimum order quantity',
        'Default supplier',
        'Default warehouse',
      ],
      [
        ['BAD-1', 'Old rate', 'RM', 'NOS', 12, '', '', '', '', ''],
        ['BAD-2', 'Exempt with a rate', 'RM', 'NOS', 5, 'Exempt', '', '', '', ''],
        ['BAD-3', 'Unknown type', 'RM', 'NOS', 0, 'Zero rated', '', '', '', ''],
        ['BAD-4', 'Decimals', 'RM', 'NOS', 18, '', '1.5', '2.5', '', ''],
        // SUP-B is a supplier of the other company.
        ['BAD-5', 'References', 'RM', 'NOS', 18, '', '', '', 'SUP-B', 'WH-OFF'],
      ],
    );
    const result = await preview(a.admin, 'items', file);
    expect(result.errors).toEqual([
      {
        row: 2,
        column: 'GST rate',
        message: 'The 12% and 28% GST rates ended on 22 September 2025. Choose 0, 5, 18 or 40.',
      },
      {
        row: 3,
        column: 'GST rate',
        message: 'The GST rate must be 0 when the tax type is Exempt.',
      },
      { row: 4, column: 'Tax type', message: 'Choose a tax type.' },
      { row: 5, column: 'Reorder level', message: 'NOS allows no decimals.' },
      { row: 5, column: 'Minimum order quantity', message: 'NOS allows no decimals.' },
      {
        row: 6,
        column: 'Default supplier',
        message:
          'Supplier SUP-B was not found. Check the spelling, or add it under Suppliers first.',
      },
      {
        row: 6,
        column: 'Default warehouse',
        message: 'Warehouse WH-OFF is inactive. Activate it or use an active one.',
      },
    ]);
  });

  it('refuses a barcode repeated in the file or used in the company, in any case; imports nothing', async () => {
    await createItem(a, 'HAS-BAR', { barcode: 'Taken-1' });
    await createItem(b, 'HAS-BAR', { barcode: 'theirs-1' });
    const good: Cell[][] = [
      ['DUP-1', 'First', 'RM', 'NOS', 18, 'twice-1'],
      // Used in the other company only: free here. No barcode: never a duplicate.
      ['DUP-2', 'Free here', 'RM', 'NOS', 18, 'theirs-1'],
      ['DUP-3', 'None', 'RM', 'NOS', 18, ''],
      ['DUP-4', 'None either', 'RM', 'NOS', 18, ''],
    ];
    const file = await sheet(
      ['Barcode'],
      [
        ...good,
        ['DUP-5', 'Again', 'RM', 'NOS', 18, ' TWICE-1 '],
        ['DUP-6', 'Taken', 'RM', 'NOS', 18, 'TAKEN-1'],
      ],
    );
    const result = await refused(a.admin, 'items', file);
    expect(result.errors).toEqual([
      {
        row: 6,
        column: 'Barcode',
        message: 'Barcode TWICE-1 is also on row 2. Each barcode may appear only once in the file.',
      },
      {
        row: 7,
        column: 'Barcode',
        message: 'Barcode TAKEN-1 is already used by another item. Use a different barcode.',
      },
    ]);
    expect(await itemsLike('DUP-')).toEqual([]);

    expect((await imported(a.admin, 'items', await sheet(['Barcode'], good))).imported).toBe(4);
    expect((await itemsLike('DUP-')).map((item) => item.barcode)).toEqual([
      'twice-1',
      'theirs-1',
      null,
      null,
    ]);
  });
});

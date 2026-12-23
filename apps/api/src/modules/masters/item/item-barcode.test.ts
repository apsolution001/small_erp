/**
 * Barcode, brand and part number of an item: a barcode belongs to one item of the company (any
 * case; many items may have none), the list and the dropdown find an item by each of the three,
 * and a scanned barcode always offers its own item first.
 */
import {
  itemListResponseSchema,
  OPTIONS_LIMIT,
  optionsResponseSchema,
  type Item,
} from '@erp/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../core/testing.js';
import { items } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  createItem,
  deactivate,
  editItem,
  expectStatus,
  fieldsOf,
  ITEMS_URL,
  patchItem,
  setUpItemCompany,
  tryCreateItem,
  type ItemCompany,
} from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('item barcode (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: ItemCompany;
  let b: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'Barcode A');
    b = await setUpItemCompany(app, 'Barcode B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function expectBarcodeTaken(response: LightMyRequestResponse, barcode: string): void {
    expect(response.statusCode, response.body).toBe(400);
    expect(fieldsOf(response)).toEqual([
      {
        path: 'barcode',
        code: 'duplicate',
        message: `Barcode ${barcode} is already used by another item. Use a different barcode.`,
      },
    ]);
  }

  describe('one item per barcode', () => {
    it('is refused in any case, on create and on edit; an inactive item still holds its own', async () => {
      const first = await createItem(a, 'HOLDER', { barcode: ' Abc-100 ' });
      expect(first.barcode).toBe('Abc-100');
      expectBarcodeTaken(await tryCreateItem(a, 'SECOND', { barcode: 'aBC-100' }), 'aBC-100');
      const other = await createItem(a, 'SECOND', { barcode: 'abc-101' });
      expectBarcodeTaken(await patchItem(a, other, { barcode: 'ABC-100' }), 'ABC-100');

      await deactivate(a, 'items', first.id);
      expectBarcodeTaken(await patchItem(a, other, { barcode: 'Abc-100' }), 'Abc-100');
    });

    it('its own item may change its case, and frees it when emptied', async () => {
      const owner = await createItem(a, 'OWNER', { barcode: 'own-1' });
      const upper = await editItem(a, owner, { barcode: 'OWN-1' });
      expect(upper.barcode).toBe('OWN-1');
      expect((await editItem(a, upper, { barcode: '  ' })).barcode).toBeNull();
      expect((await createItem(a, 'NEXT-OWNER', { barcode: 'own-1' })).barcode).toBe('own-1');
    });

    it('is per company, and any number of items may have none', async () => {
      await createItem(a, 'SHARED', { barcode: 'shared-1' });
      expect((await createItem(b, 'SHARED', { barcode: 'shared-1' })).barcode).toBe('shared-1');
      for (const [code, barcode] of [
        ['NONE-1', undefined],
        ['NONE-2', ''],
        ['NONE-3', '   '],
      ] as const) {
        expect((await createItem(a, code, { barcode })).barcode).toBeNull();
      }
    });

    it('a clash names the right field: the code, or the barcode', async () => {
      await createItem(a, 'CLASH', { barcode: 'clash-bar' });
      const code = await tryCreateItem(a, 'clash', { barcode: 'clash-free' });
      expect(fieldsOf(code)).toEqual([
        {
          path: 'code',
          code: 'duplicate',
          message: 'Code CLASH is already used by another item. Use a different code.',
        },
      ]);
      expectBarcodeTaken(await tryCreateItem(a, 'CLASH-2', { barcode: 'clash-bar' }), 'clash-bar');
      // A code equal to another item's barcode is no clash: they are two different things.
      expect((await createItem(a, 'CLASH-BAR')).code).toBe('CLASH-BAR');
    });

    it('two items saved at the same moment: exactly one gets the barcode', async () => {
      const responses = await Promise.all([
        tryCreateItem(a, 'RACE-1', { barcode: 'race' }),
        tryCreateItem(a, 'RACE-2', { barcode: 'RACE' }),
      ]);
      expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 400]);
    });
  });

  describe('search', () => {
    let pump: Item;

    beforeAll(async () => {
      pump = await createItem(a, 'PUMP', {
        brand: 'Kirloskar',
        partNumber: 'KP/77-X',
        barcode: '8901234567894',
      });
      await createItem(b, 'PUMP-B', {
        brand: 'Kirloskar',
        partNumber: 'KP/77-X',
        barcode: '8901234567894',
      });
    });

    async function options(q: string) {
      const url = `${ITEMS_URL}/options?q=${encodeURIComponent(q)}`;
      const response = await a.admin.browser.get(url);
      expectStatus(response, 200);
      return optionsResponseSchema.parse(response.json());
    }

    it.each([
      ['brand', 'kirlos'],
      ['part number', 'kp/77'],
      ['barcode', '890123456'],
    ])('finds an item by its %s, only in its own company', async (_what, q) => {
      const url = `${ITEMS_URL}?q=${encodeURIComponent(q)}`;
      const response = await a.admin.browser.get(url);
      expectStatus(response, 200);
      const list = itemListResponseSchema.parse(response.json());
      expect(list.items.map((item) => item.id)).toEqual([pump.id]);
      expect(list.total).toBe(1);
      expect((await options(q)).items.map((option) => option.id)).toEqual([pump.id]);
    });

    it('offers the exact barcode first, then the exact code, then the rest by code', async () => {
      const userId = a.admin.session.user.id;
      // More than one page of items that contain the scanned text and sort before the right one.
      await tdb.db.insert(items).values(
        Array.from({ length: OPTIONS_LIMIT + 5 }, (_, index) => ({
          companyId: a.companyId,
          code: `A-${String(index).padStart(3, '0')}`,
          name: `Holder for sc-4711 no. ${index}`,
          itemType: 'RM',
          uomId: a.nos.id,
          gstRate: '18',
          createdBy: userId,
          updatedBy: userId,
        })),
      );
      await createItem(a, 'SC-4711');
      await createItem(a, 'ZZ-SCANNED', { barcode: 'Sc-4711' });

      const found = await options(' sC-4711 ');
      expect(found.truncated).toBe(true);
      expect(found.items).toHaveLength(OPTIONS_LIMIT);
      expect(found.items.slice(0, 4).map((option) => option.code)).toEqual([
        'ZZ-SCANNED',
        'SC-4711',
        'A-000',
        'A-001',
      ]);
    });

    it('never offers an inactive item, even by its exact barcode', async () => {
      const gone = await createItem(a, 'GONE', { barcode: 'gone-1' });
      await deactivate(a, 'items', gone.id);
      expect((await options('gone-1')).items).toEqual([]);
    });
  });
});

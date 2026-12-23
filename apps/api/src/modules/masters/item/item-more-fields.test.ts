/**
 * Optional item details: purchase item yes/no, size, material grade, weight per unit, maximum stock
 * level (the unit's decimals, never below the reorder level) and lead time in days.
 */
import type { Item, ItemInput } from '@erp/shared';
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
  createItem,
  editItem,
  errorOf,
  expectStatus,
  fieldsOf,
  ITEMS_URL,
  patchItem,
  readItem,
  setUpItemCompany,
  tryCreateItem,
  type ItemCompany,
} from './test-support.js';

const DEFAULTS = {
  isPurchase: true,
  size: null,
  materialGrade: null,
  weightPerUnit: '0.000',
  maxStockLevel: '0.000',
  leadTimeDays: 0,
};

const FILLED = {
  isPurchase: false,
  size: 'M8 x 40',
  materialGrade: 'SS 304',
  weightPerUnit: '0.125',
  maxStockLevel: '500',
  leadTimeDays: 15,
} satisfies Partial<ItemInput>;

const FILLED_SAVED = { ...FILLED, maxStockLevel: '500.000' };

describe.skipIf(testDatabaseUrl() === null)('more item fields (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: ItemCompany;
  let b: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'More Fields A');
    b = await setUpItemCompany(app, 'More Fields B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** Refused on that field alone, both on a new item and on a saved one, which stays as it was. */
  async function expectRefused(saved: Item, path: string, changes: Partial<ItemInput>) {
    for (const response of [
      await tryCreateItem(a, 'REFUSED', changes),
      await patchItem(a, saved, changes),
    ]) {
      expectStatus(response, 400);
      expect(fieldsOf(response), JSON.stringify(changes)).toEqual([
        expect.objectContaining({ path }),
      ]);
    }
    expect(await readItem(a, saved.id)).toEqual(saved);
  }

  it('are all optional and have defaults', async () => {
    const item = await createItem(a, 'PLAIN');
    expect(item).toMatchObject(DEFAULTS);
    expect(await readItem(a, item.id)).toEqual(item);
  });

  it('are saved, changed and cleared', async () => {
    const item = await createItem(a, 'FILLED', FILLED);
    expect(item).toMatchObject(FILLED_SAVED);
    expect(await readItem(a, item.id)).toEqual(item);

    const changed = await editItem(a, item, { isPurchase: true, size: 'M10', leadTimeDays: 365 });
    expect(changed).toMatchObject({
      ...FILLED_SAVED,
      isPurchase: true,
      size: 'M10',
      leadTimeDays: 365,
    });
    expect(await readItem(a, item.id)).toEqual(changed);

    const cleared = await editItem(a, changed, {
      size: '',
      materialGrade: '',
      weightPerUnit: '0',
      maxStockLevel: '0',
      leadTimeDays: 0,
    });
    expect(cleared).toMatchObject(DEFAULTS);
    expect(await readItem(a, item.id)).toEqual(cleared);
  });

  it('the lead time is whole days from 0 to 365', async () => {
    const item = await createItem(a, 'LEAD');
    for (const leadTimeDays of [-1, 1.5, 366]) {
      await expectRefused(item, 'leadTimeDays', { leadTimeDays });
    }
  });

  it('the weight has at most 3 decimals, whatever the unit allows', async () => {
    const item = await createItem(a, 'WEIGHT', { weightPerUnit: '1.125' });
    expect(item).toMatchObject({ uom: { decimals: 0 }, weightPerUnit: '1.125' });
    const plain = await createItem(a, 'WEIGHT-2');
    for (const weightPerUnit of ['1.1255', '-1', 'heavy']) {
      await expectRefused(plain, 'weightPerUnit', { weightPerUnit });
    }
  });

  it('the maximum stock level has no more decimals than the unit', async () => {
    const item = await createItem(a, 'FINE');
    const tooFine = {
      path: 'maxStockLevel',
      code: 'too_many_decimals',
      message: 'NOS allows no decimals.',
    };
    for (const response of [
      await tryCreateItem(a, 'FINE-NEW', { maxStockLevel: '10.5' }),
      await patchItem(a, item, { maxStockLevel: '10.5' }),
    ]) {
      expectStatus(response, 400);
      expect(fieldsOf(response)).toEqual([tooFine]);
    }

    const coil = await createItem(a, 'COIL', { uomId: a.kg.id, maxStockLevel: '10.5' });
    expect(coil.maxStockLevel).toBe('10.500');
    const toWhole = await patchItem(a, coil, { uomId: a.nos.id, maxStockLevel: '10.5' });
    expect(fieldsOf(toWhole)).toEqual([tooFine]);
  });

  it('the maximum is not below the reorder level when both are set', async () => {
    const item = await createItem(a, 'LEVELS');
    // 9 against 10: compared as numbers, not as text.
    await expectRefused(item, 'maxStockLevel', { reorderLevel: '10', maxStockLevel: '9' });

    for (const [reorderLevel, maxStockLevel] of [
      ['10', '10'],
      ['9', '10'],
      ['10', '0'],
      ['0', '9'],
    ] as const) {
      const saved = await editItem(a, item, { reorderLevel, maxStockLevel });
      expect(saved).toMatchObject({
        reorderLevel: `${reorderLevel}.000`,
        maxStockLevel: `${maxStockLevel}.000`,
      });
    }
  });

  it('another company can neither read nor change them', async () => {
    const item = await createItem(a, 'PRIVATE', FILLED);
    const read = await b.admin.browser.get(`${ITEMS_URL}/${item.id}`);
    const patched = await patchItem(b, item, { uomId: b.nos.id, size: 'Taken over' });
    for (const response of [read, patched]) {
      expectStatus(response, 404);
      expect(errorOf(response).code).toBe('not_found');
      expect(response.body).not.toContain(FILLED.size);
    }
    expect(await readItem(a, item.id)).toEqual(item);

    // The same code is free in the other company, with its own values.
    expect(await createItem(b, 'PRIVATE')).toMatchObject(DEFAULTS);
  });
});

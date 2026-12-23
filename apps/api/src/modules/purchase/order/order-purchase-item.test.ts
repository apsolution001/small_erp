/**
 * Only purchase items (`items.is_purchase`) are offered and accepted on a purchase order; an item
 * already on the saved order stays allowed after the item is turned off.
 */
import { itemSchema, optionsResponseSchema, type Item } from '@erp/shared';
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
  create,
  edit,
  priced,
  PURCHASE_ORDER,
  tryCreate,
  tryEdit,
} from '../../documents/second-unit.test-support.js';
import { patchItem } from '../../masters/item/test-support.js';
import {
  addItem,
  expectStatus,
  fieldsOf,
  setUpPurchaseCompany,
  type PurchaseCompany,
} from '../purchase-common/test-support.js';

describe.skipIf(testDatabaseUrl() === null)('purchase items on a purchase order', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: PurchaseCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    a = await setUpPurchaseCompany(app, tdb.db, 'Purchase Item Company');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const order = (...lines: object[]) => ({
    supplierId: a.supplierMh.id,
    documentDate: '2026-12-05',
    lines,
  });

  async function stopBuying(item: Item): Promise<void> {
    const response = await patchItem(a, item, { isPurchase: false });
    expectStatus(response, 200);
    expect(itemSchema.parse(response.json()).isPurchase).toBe(false);
  }

  async function offered(query: string): Promise<(string | null)[]> {
    const response = await a.admin.browser.get(`/api/masters/items/options?${query}`);
    expectStatus(response, 200);
    return optionsResponseSchema.parse(response.json()).items.map((item) => item.code);
  }

  it('is not offered to the purchase order, but still to every other screen', async () => {
    const item = await addItem(a, 'HIDDEN-1', a.bolt);
    expect(await offered('q=HIDDEN-1&isPurchase=true')).toEqual(['HIDDEN-1']);
    await stopBuying(item);
    expect(await offered('q=HIDDEN-1&isPurchase=true')).toEqual([]);
    expect(await offered('q=HIDDEN-1')).toEqual(['HIDDEN-1']);
    expect(await offered('q=HIDDEN-1&isSales=true')).toEqual(['HIDDEN-1']);
  });

  it('is refused on a new order, on its own line', async () => {
    const item = await addItem(a, 'REFUSED-1', a.bolt);
    await stopBuying(item);
    const response = await tryCreate(
      a,
      PURCHASE_ORDER,
      order(priced(a.bolt, '1', '10'), priced(item, '1', '10')),
    );
    expectStatus(response, 400);
    expect(fieldsOf(response)).toMatchObject([
      { path: 'lines.1.itemId', code: 'not_purchase_item' },
    ]);
  });

  it('stays on a saved order, but is not added to one that did not have it', async () => {
    const item = await addItem(a, 'KEPT-1', a.bolt);
    const body = order(priced(item, '2', '10'));
    const saved = await create(a, PURCHASE_ORDER, body);
    const other = await create(a, PURCHASE_ORDER, order(priced(a.bolt, '1', '10')));
    await stopBuying(item);
    await edit(a, PURCHASE_ORDER, saved.id, { ...body, notes: 'Checked' });

    const added = await tryEdit(a, PURCHASE_ORDER, other.id, body);
    expectStatus(added, 400);
    expect(fieldsOf(added)).toMatchObject([{ path: 'lines.0.itemId', code: 'not_purchase_item' }]);
  });
});

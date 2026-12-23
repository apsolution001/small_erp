/**
 * Only sales items (`items.is_sales`) are offered and accepted on a sales order; an item already on
 * the saved order, or taken over from its quotation, stays allowed after the item is turned off.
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
  posted,
  priced,
  QUOTATION,
  SALES_ORDER,
  tryCreate,
} from '../../documents/second-unit.test-support.js';
import { patchItem } from '../../masters/item/test-support.js';
import {
  addSalesItem,
  expectStatus,
  fieldsOf,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import { fromQuotation } from './test-support.js';

describe.skipIf(testDatabaseUrl() === null)('sales items on a sales order', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SalesCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    a = await setUpSalesCompany(app, tdb.db, 'Sales Item Company');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const order = (...lines: object[]) => ({
    customerId: a.customerMh.id,
    documentDate: '2026-12-05',
    lines,
  });

  async function stopSelling(item: Item): Promise<void> {
    const response = await patchItem(a, item, { isSales: false });
    expectStatus(response, 200);
    expect(itemSchema.parse(response.json()).isSales).toBe(false);
  }

  async function offered(query: string): Promise<(string | null)[]> {
    const response = await a.admin.browser.get(`/api/masters/items/options?${query}`);
    expectStatus(response, 200);
    return optionsResponseSchema.parse(response.json()).items.map((item) => item.code);
  }

  it('is not offered to the sales order, but still to every other screen', async () => {
    const item = await addSalesItem(a, 'HIDDEN-1', a.bolt);
    expect(await offered('q=HIDDEN-1&isSales=true')).toEqual(['HIDDEN-1']);
    await stopSelling(item);
    expect(await offered('q=HIDDEN-1&isSales=true')).toEqual([]);
    expect(await offered('q=HIDDEN-1')).toEqual(['HIDDEN-1']);
  });

  it('is refused on a new order, on its own line', async () => {
    const item = await addSalesItem(a, 'REFUSED-1', a.bolt);
    await stopSelling(item);
    const response = await tryCreate(
      a,
      SALES_ORDER,
      order(priced(a.bolt, '1', '10'), priced(item, '1', '10')),
    );
    expectStatus(response, 400);
    expect(fieldsOf(response)).toMatchObject([{ path: 'lines.1.itemId', code: 'not_sales_item' }]);
  });

  it('stays on a saved order and on the order of a quotation', async () => {
    const item = await addSalesItem(a, 'KEPT-1', a.bolt);
    const body = order(priced(item, '2', '10'));
    const saved = await create(a, SALES_ORDER, body);
    const quotation = await posted(a, QUOTATION, body);
    await stopSelling(item);
    await edit(a, SALES_ORDER, saved.id, { ...body, notes: 'Checked' });
    await create(a, SALES_ORDER, { ...order(), ...fromQuotation(quotation) });
  });
});

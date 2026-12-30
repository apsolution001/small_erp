/**
 * What an item's use fixes (2026-12-28): its main unit once it is on any document line (drafts
 * too), a production template or a stock row; the decimals of that unit, which can then only be
 * raised; and its active state while it has stock. Races with a posting:
 * `core/stock/master-locks.test.ts`.
 */
import {
  customerSchema,
  itemSchema,
  openingStockSchema,
  uomSchema,
  type Item,
  type Uom,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, openingStockLines } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addUnit } from '../../documents/second-unit.test-support.js';
import {
  addSupplier,
  addWarehouse,
  createItem,
  editItem,
  errorOf,
  expectStatus,
  fieldsOf,
  ITEMS_URL,
  patchItem,
  readItem,
  setUpItemCompany,
  type ItemCompany,
} from './test-support.js';

const OPENING = '/api/inventory/opening-stock';
const ADJUSTMENTS = '/api/inventory/adjustments';
const DATE = '2026-12-01';

interface Company extends ItemCompany {
  supplierId: string;
  customerId: string;
  main: string;
  yard: string;
}

describe.skipIf(testDatabaseUrl() === null)('an item in use (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: Company;
  let b: Company;
  let itemNo = 0;

  async function company(name: string): Promise<Company> {
    const co = await setUpItemCompany(app, name);
    const customer = await co.admin.browser.post('/api/masters/customers', {
      code: 'CUS',
      name: 'Customer',
      billing: { stateCode: '27' },
    });
    expectStatus(customer, 201);
    return {
      ...co,
      supplierId: (await addSupplier(co, 'SUP')).id,
      customerId: customerSchema.parse(customer.json()).id,
      main: (await addWarehouse(co, 'MAIN')).id,
      yard: (await addWarehouse(co, 'YARD')).id,
    };
  }

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    a = await company('In Use A');
    b = await company('In Use B');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** A new RM item in KG. */
  const newItem = (co: Company, overrides: Parameters<typeof createItem>[2] = {}) => {
    itemNo += 1;
    return createItem(co, `USE-${String(itemNo)}`, { uomId: co.kg.id, ...overrides });
  };

  async function save(co: Company, url: string, body: object): Promise<void> {
    expectStatus(await co.admin.browser.post(url, body), 201);
  }

  const openingBody = (co: Company, itemId: string, qty: string) => ({
    documentDate: DATE,
    warehouseId: co.main,
    lines: [{ itemId, qty }],
  });

  /** A posted opening stock in Main; returns its id. */
  async function stocked(co: Company, itemId: string, qty: string): Promise<string> {
    const draft = await co.admin.browser.post(OPENING, openingBody(co, itemId, qty));
    expectStatus(draft, 201);
    const { id } = openingStockSchema.parse(draft.json());
    expectStatus(await co.admin.browser.post(`${OPENING}/${id}/post`), 200);
    return id;
  }

  // ---------- main unit ----------

  async function expectUnitFixed(co: Company, item: Item): Promise<void> {
    const refused = await patchItem(co, item, { uomId: co.nos.id });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(fieldsOf(refused)).toEqual([
      expect.objectContaining({ path: 'uomId', code: 'unit_in_use' }),
    ]);
    expect((await readItem(co, item.id)).uom.id).toBe(co.kg.id);
  }

  describe('main unit', () => {
    it('can be changed while nothing uses the item', async () => {
      const item = await newItem(a);
      const changed = await editItem(a, item, { uomId: a.nos.id });
      expect(changed.uom.id).toBe(a.nos.id);
    });

    const priced = (itemId: string) => ({ itemId, qty: '1', rate: '10', gstRate: 18 });
    /** Every document that can be saved as a draft on its own, with `item` on a line. */
    const drafts: Record<string, (item: string, fg: string) => object> = {
      '/api/inventory/opening-stock': (item) => openingBody(a, item, '1'),
      '/api/inventory/adjustments': (item) => ({
        documentDate: DATE,
        warehouseId: a.main,
        reason: 'OTHER',
        lines: [{ itemId: item, qty: '1', direction: 'IN' }],
      }),
      '/api/inventory/stock-transfers': (item) => ({
        documentDate: DATE,
        fromWarehouseId: a.main,
        toWarehouseId: a.yard,
        lines: [{ itemId: item, qty: '1' }],
      }),
      '/api/production/daily-production': (item, fg) => ({
        documentDate: DATE,
        fgLines: [{ itemId: fg, qty: '1', warehouseId: a.main }],
        rmLines: [{ itemId: item, qty: '1', warehouseId: a.main }],
      }),
      '/api/production/daily-production/templates': (item, fg) => ({
        name: `Template ${item}`,
        fgLines: [{ itemId: fg }],
        rmLines: [{ itemId: item }],
      }),
      '/api/purchase/orders': (item) => ({
        documentDate: DATE,
        supplierId: a.supplierId,
        lines: [priced(item)],
      }),
      '/api/purchase/receipts': (item) => ({
        documentDate: DATE,
        supplierId: a.supplierId,
        warehouseId: a.main,
        lines: [{ itemId: item, qty: '1' }],
      }),
      '/api/sales/quotations': (item) => ({
        documentDate: DATE,
        customerId: a.customerId,
        lines: [priced(item)],
      }),
      '/api/sales/orders': (item) => ({
        documentDate: DATE,
        customerId: a.customerId,
        lines: [priced(item)],
      }),
      '/api/sales/delivery-challans': (item) => ({
        documentDate: DATE,
        customerId: a.customerId,
        warehouseId: a.main,
        lines: [{ itemId: item, qty: '1' }],
      }),
    };

    it.each(Object.keys(drafts))('is fixed by a draft of %s', async (url) => {
      const item = await newItem(a);
      const goods = await newItem(a, { itemType: 'FG' });
      await save(a, url, drafts[url]?.(item.id, goods.id) ?? {});
      await expectUnitFixed(a, item);
      // The other fields can still be edited.
      expect((await editItem(a, item, { name: 'Renamed' })).name).toBe('Renamed');
    });

    it('is free again once the only draft is deleted', async () => {
      const item = await newItem(a);
      const draft = await a.admin.browser.post(OPENING, openingBody(a, item.id, '1'));
      expectStatus(draft, 201);
      await expectUnitFixed(a, item);
      const url = `${OPENING}/${openingStockSchema.parse(draft.json()).id}`;
      expectStatus(await a.admin.browser.request({ method: 'DELETE', url }), 204);
      expect((await editItem(a, item, { uomId: a.nos.id })).uom.id).toBe(a.nos.id);
    });

    it('is fixed by stock ledger rows alone, also at stock 0', async () => {
      const item = await newItem(a);
      const id = await stocked(a, item.id, '4');
      expectStatus(await a.admin.browser.post(`${OPENING}/${id}/cancel`), 200);
      // Leave only the stock rows: whatever happens to a document, the ledger is never deleted.
      await tdb.db.delete(openingStockLines).where(eq(openingStockLines.documentId, id));
      await expectUnitFixed(a, item);
    });

    it('another company’s use does not count', async () => {
      const mine = await newItem(a);
      const theirs = await newItem(b);
      await stocked(b, theirs.id, '1');
      // Not possible through the API: a line of company B that names company A's item.
      await tdb.db
        .update(openingStockLines)
        .set({ itemId: mine.id })
        .where(
          and(
            eq(openingStockLines.companyId, b.companyId),
            eq(openingStockLines.itemId, theirs.id),
          ),
        );
      expect((await editItem(a, mine, { uomId: a.nos.id })).uom.id).toBe(a.nos.id);
      await expectUnitFixed(b, theirs);
    });

    it('every table with an item is known to the rule', async () => {
      const rows = await tdb.db.execute<{ name: string }>(sql`
        select table_name as name from information_schema.columns
         where table_schema = 'public' and column_name = 'item_id' order by table_name`);
      // Only which items the Admins were told about: no quantity, so it does not fix the unit.
      const withoutQuantity = ['low_stock_alert_items'];
      // A new table here must also be added to QUANTITY_TABLES in item-usage.repo.ts.
      const names = rows.map((row) => row.name).filter((name) => !withoutQuantity.includes(name));
      expect(names).toEqual([
        'delivery_challan_lines',
        'goods_receipt_lines',
        'opening_stock_lines',
        'production_entry_lines',
        'production_template_lines',
        'purchase_bill_lines',
        'purchase_order_lines',
        'purchase_return_lines',
        'quotation_lines',
        'sales_invoice_lines',
        'sales_order_lines',
        'sales_return_lines',
        'stock_adjustment_lines',
        'stock_balances',
        'stock_ledger',
        'stock_transfer_lines',
      ]);
    });
  });

  // ---------- decimals of the unit ----------

  const setDecimals = (co: Company, unit: Uom, decimals: number) =>
    co.admin.browser.request({
      method: 'PATCH',
      url: `/api/masters/uoms/${unit.id}`,
      payload: { code: unit.code, name: unit.name, decimals },
    });

  describe('decimals of the main unit', () => {
    it('can be lowered while its items are not used, whatever another company does', async () => {
      const unit = await addUnit(a, 'FREE', 3);
      await newItem(a, { uomId: unit.id });
      const theirs = await addUnit(b, 'FREE', 3);
      await stocked(b, (await newItem(b, { uomId: theirs.id })).id, '2.5');
      const lowered = await setDecimals(a, unit, 0);
      expectStatus(lowered, 200);
      expect(uomSchema.parse(lowered.json()).decimals).toBe(0);
    });

    it('can’t be lowered once an item is only on a draft; raising and renaming stay free', async () => {
      const unit = await addUnit(a, 'LTR', 2);
      const item = await newItem(a, { uomId: unit.id });
      await save(a, OPENING, openingBody(a, item.id, '2.5'));
      for (const decimals of [1, 0]) {
        const refused = await setDecimals(a, unit, decimals);
        expect(refused.statusCode, refused.body).toBe(400);
        expect(fieldsOf(refused)).toEqual([
          expect.objectContaining({ path: 'decimals', code: 'decimals_in_use' }),
        ]);
      }
      expectStatus(await setDecimals(a, { ...unit, name: 'Litre' }, 2), 200);
      const raised = await setDecimals(a, unit, 3);
      expectStatus(raised, 200);
      expect(uomSchema.parse(raised.json()).decimals).toBe(3);
      // Raised is the new floor.
      expect((await setDecimals(a, unit, 2)).statusCode).toBe(400);
    });

    it('a unit used only as a second unit can be lowered', async () => {
      const box = await addUnit(a, 'BOX', 2);
      const item = await newItem(a, { secondUomId: box.id, secondUomFactor: '12' });
      await save(a, '/api/purchase/receipts', {
        documentDate: DATE,
        supplierId: a.supplierId,
        warehouseId: a.main,
        lines: [{ itemId: item.id, qty: '1.5', uomId: box.id }],
      });
      expectStatus(await setDecimals(a, box, 0), 200);
      expect((await setDecimals(a, a.kg, 2)).statusCode).toBe(400);
    });
  });

  // ---------- deactivating ----------

  describe('deactivating', () => {
    const deactivations = (id: string) =>
      tdb.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'masters.item.deactivate'), eq(auditLog.entityId, id)));

    it('is refused while any warehouse holds the item, and allowed at 0', async () => {
      const item = await newItem(a);
      const url = `${ITEMS_URL}/${item.id}/deactivate`;
      await stocked(a, item.id, '0.001');

      const refused = await a.admin.browser.post(url);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(errorOf(refused)).toMatchObject({ code: 'not_allowed' });
      expect(errorOf(refused).message).toContain(item.code);
      expect((await readItem(a, item.id)).isActive).toBe(true);
      expect(await deactivations(item.id)).toEqual([]);

      const out = await a.admin.browser.post(ADJUSTMENTS, {
        documentDate: DATE,
        warehouseId: a.main,
        reason: 'OTHER',
        lines: [{ itemId: item.id, qty: '0.001', direction: 'OUT' }],
      });
      expectStatus(out, 201);
      const { id } = out.json<{ id: string }>();
      expectStatus(await a.admin.browser.post(`${ADJUSTMENTS}/${id}/post`), 200);
      const off = await a.admin.browser.post(url);
      expectStatus(off, 200);
      expect(itemSchema.parse(off.json()).isActive).toBe(false);
      expect(await deactivations(item.id)).toHaveLength(1);
    });

    it('an item that is only on a draft can be deactivated', async () => {
      const item = await newItem(a);
      await save(a, OPENING, openingBody(a, item.id, '5'));
      expectStatus(await a.admin.browser.post(`${ITEMS_URL}/${item.id}/deactivate`), 200);
    });
  });
});

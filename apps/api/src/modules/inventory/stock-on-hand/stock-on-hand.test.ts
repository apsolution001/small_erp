/**
 * Stock on Hand report: item × warehouse rows from the balances, zero rows hidden, filters (item
 * type, warehouse, below reorder level on the item's total across warehouses, search), sorting,
 * Excel export (audited), isolation and permissions.
 */
import { stockOnHandResponseSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addRole, expectStatus, inventoryKit, type InventoryKit } from '../test-support.js';

const BASE = '/api/inventory/stock-on-hand';

describe.skipIf(testDatabaseUrl() === null)(
  'stock on hand report (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let admin: SignedInUser;
    let other: SignedInUser;
    let kit: InventoryKit;
    let short: string;
    let finished: string;
    let noReorder: string;
    let usedUp: string;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      admin = await signUpAdmin(app, 'On Hand Co');
      other = await signUpAdmin(app, 'Other On Hand Co');
      kit = await inventoryKit(admin);
      await inventoryKit(other);

      short = await kit.item('Alpha Short', { reorderLevel: '20' });
      finished = await kit.item('Beta Finished', { itemType: 'FG', reorderLevel: '5' });
      noReorder = await kit.item('Gamma Plain');
      usedUp = await kit.item('Delta Used Up', { reorderLevel: '1' });
      await kit.openingStock(kit.main, [
        { itemId: short, qty: '10' },
        { itemId: finished, qty: '8' },
        { itemId: noReorder, qty: '1' },
        { itemId: usedUp, qty: '2' },
      ]);
      await kit.openingStock(kit.yard, [{ itemId: short, qty: '5' }]);
      await kit.adjustment(kit.main, [{ itemId: usedUp, qty: '2', direction: 'OUT' }]);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    async function onHand(query = '', as: SignedInUser = admin) {
      const response = await as.browser.get(`${BASE}${query}`);
      expectStatus(response, 200);
      return stockOnHandResponseSchema.parse(response.json());
    }

    const pairs = (report: Awaited<ReturnType<typeof onHand>>) =>
      report.items.map((row) => [row.item.name, row.warehouse.name, row.qty, row.belowReorder]);

    it('lists item × warehouse with stock, item code order; zero rows are hidden', async () => {
      const report = await onHand();
      expect(report.total).toBe(4);
      expect(pairs(report)).toEqual([
        ['Alpha Short', 'Main Store', '10.000', true],
        ['Alpha Short', 'Yard', '5.000', true],
        ['Beta Finished', 'Main Store', '8.000', false],
        ['Gamma Plain', 'Main Store', '1.000', false],
      ]);
      expect(report.items[0]).toMatchObject({
        reorderLevel: '20.000',
        item: { id: short, uomDecimals: 3 },
      });
    });

    it('filters by item type, warehouse, below reorder level and search', async () => {
      expect(pairs(await onHand('?itemType=FG'))).toEqual([
        ['Beta Finished', 'Main Store', '8.000', false],
      ]);
      // Below reorder looks at the total across ALL warehouses (15 < 20), even with a warehouse.
      expect(pairs(await onHand(`?warehouseId=${kit.yard}`))).toEqual([
        ['Alpha Short', 'Yard', '5.000', true],
      ]);
      expect(pairs(await onHand('?belowReorder=true'))).toEqual([
        ['Alpha Short', 'Main Store', '10.000', true],
        ['Alpha Short', 'Yard', '5.000', true],
      ]);
      expect((await onHand('?belowReorder=false')).total).toBe(4);
      expect(pairs(await onHand('?q=gamma'))).toEqual([
        ['Gamma Plain', 'Main Store', '1.000', false],
      ]);
    });

    it('sorts by quantity and pages', async () => {
      const byQty = await onHand('?sort=qty&dir=desc');
      expect(byQty.items.map((row) => row.qty)).toEqual(['10.000', '8.000', '5.000', '1.000']);
      const page = await onHand('?sort=qty&dir=desc&pageSize=3&page=2');
      expect(page).toMatchObject({ total: 4, page: 2 });
      expect(page.items.map((row) => row.qty)).toEqual(['1.000']);
    });

    it('exports every row of the filters as Excel, audited', async () => {
      const response = await admin.browser.get(`${BASE}/export?belowReorder=true`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="stock-on-hand-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(response.rawPayload);
      expect(rows[0]).toEqual([
        'Item code',
        'Item name',
        'Item type',
        'Warehouse',
        'Bin',
        'Quantity',
        'Unit',
        'Reorder level',
        'Maximum stock level',
        'Below reorder level',
        'Above maximum stock level',
      ]);
      expect(rows).toHaveLength(3);
      expect(rows[1]?.[2]).toBe('Raw material');
      expect(rows[1]?.[9]).toBe('Yes');
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'inventory.stockOnHand.export'));
      expect(audit).toMatchObject({ changes: { rows: 2, filters: { belowReorder: true } } });
    });

    it("shows only the session company's stock", async () => {
      expect(await onHand('', other)).toMatchObject({ total: 0, items: [] });
    });

    it('needs inventory.stockOnHand.view (and .export for the Excel file)', async () => {
      await addRole(admin, 'On Hand Viewer', ['inventory.stockOnHand.view']);
      await addRole(admin, 'No On Hand', ['inventory.lowStock.view']);
      const viewer = await signInWithRole(app, admin, 'On Hand Viewer');
      const outsider = await signInWithRole(app, admin, 'No On Hand');
      expect((await viewer.browser.get(BASE)).statusCode).toBe(200);
      expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expect((await outsider.browser.get(BASE)).statusCode).toBe(403);
    });
  },
);

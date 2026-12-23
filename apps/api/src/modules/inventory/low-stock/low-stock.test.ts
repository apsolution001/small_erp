/**
 * Low Stock report: active items with a reorder level above 0 whose total across all warehouses
 * is below it (exactly at the level is not low; no stock at all counts as 0), shortage math,
 * the default supplier and minimum order, sorting, search, the badge count, Excel export (audited), isolation and permissions.
 */
import {
  lowStockCountSchema,
  lowStockResponseSchema,
  supplierSchema,
  type Supplier,
} from '@erp/shared';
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

const BASE = '/api/inventory/low-stock';

describe.skipIf(testDatabaseUrl() === null)('low stock report (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let supplier: Supplier;
  let split: string;
  let empty: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Low Co');
    other = await signUpAdmin(app, 'Other Low Co');
    kit = await inventoryKit(admin);
    await inventoryKit(other);

    const created = await admin.browser.post('/api/masters/suppliers', {
      code: 'SUP-LOW',
      name: 'Low Metals',
      address: { stateCode: '27' },
    });
    expectStatus(created, 201);
    supplier = supplierSchema.parse(created.json());

    // Low: 12.5 across two warehouses < 20 → shortage 7.5.
    split = await kit.item('Split Stock', {
      reorderLevel: '20',
      minOrderQty: '25',
      defaultSupplierId: supplier.id,
      brand: 'Tata',
    });
    // Low: nothing at all → total 0, shortage 4.
    empty = await kit.item('Empty Shelf', { reorderLevel: '4', uom: 'NOS' });
    // Not low: above, exactly at, no reorder level, inactive.
    const plenty = await kit.item('Plenty', { reorderLevel: '5' });
    const exact = await kit.item('Exactly At', { reorderLevel: '3' });
    const noLevel = await kit.item('No Level');
    await kit.item('Inactive Low', { reorderLevel: '10', active: false });
    await kit.openingStock(kit.main, [
      { itemId: split, qty: '10' },
      { itemId: plenty, qty: '8' },
      { itemId: exact, qty: '3' },
      { itemId: noLevel, qty: '1' },
    ]);
    await kit.openingStock(kit.yard, [{ itemId: split, qty: '2.5' }]);
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function lowStock(query = '', as: SignedInUser = admin) {
    const response = await as.browser.get(`${BASE}${query}`);
    expectStatus(response, 200);
    return lowStockResponseSchema.parse(response.json());
  }

  async function count(as: SignedInUser = admin) {
    const response = await as.browser.get(`${BASE}/count`);
    expectStatus(response, 200);
    return lowStockCountSchema.parse(response.json()).count;
  }

  it('lists active items below their reorder level with total and shortage', async () => {
    const report = await lowStock();
    expect(report.total).toBe(2);
    expect(report.items).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ id: split, name: 'Split Stock' }) as unknown,
        totalQty: '12.500',
        reorderLevel: '20.000',
        shortage: '7.500',
        defaultSupplier: { id: supplier.id, code: 'SUP-LOW', name: 'Low Metals' },
        minOrderQty: '25.000',
      }),
      expect.objectContaining({
        item: expect.objectContaining({ id: empty, uomDecimals: 0 }) as unknown,
        totalQty: '0.000',
        reorderLevel: '4.000',
        shortage: '4.000',
        defaultSupplier: null,
        minOrderQty: '0.000',
      }),
    ]);
  });

  it('sorts by shortage, searches by code, name or brand, pages', async () => {
    const asc = await lowStock('?sort=shortage');
    expect(asc.items.map((row) => row.shortage)).toEqual(['4.000', '7.500']);
    const desc = await lowStock('?sort=shortage&dir=desc&pageSize=1');
    expect(desc).toMatchObject({ total: 2, pageSize: 1 });
    expect(desc.items.map((row) => row.item.id)).toEqual([split]);
    expect((await lowStock('?q=empty')).items.map((row) => row.item.id)).toEqual([empty]);
    expect((await lowStock('?q=tata')).items.map((row) => row.item.id)).toEqual([split]);
  });

  it('counts the low items for the badge, and follows stock changes', async () => {
    expect(await count()).toBe(2);
    await kit.adjustment(kit.main, [{ itemId: empty, qty: '4', direction: 'IN' }]);
    expect(await count()).toBe(1);
    expect((await lowStock()).items.map((row) => row.item.id)).toEqual([split]);
  });

  it('exports every row as Excel, audited', async () => {
    const response = await admin.browser.get(`${BASE}/export`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(response.headers['content-disposition']).toMatch(
      /attachment; filename="low-stock-\d{4}-\d{2}-\d{2}\.xlsx"/,
    );
    const rows = await readXlsxRows(response.rawPayload);
    expect(rows[0]).toEqual([
      'Item code',
      'Item name',
      'Unit',
      'Total stock',
      'Reorder level',
      'Shortage',
      'Supplier code',
      'Supplier name',
      'Delivery days from supplier',
      'Minimum order quantity',
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[1]?.[1]).toBe('Split Stock');
    // The quantities are number cells ('12.500' reads back as 12.5).
    expect(rows[1]?.slice(3)).toEqual(['12.5', '20', '7.5', 'SUP-LOW', 'Low Metals', '0', '25']);
    const audits = await tdb.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'inventory.lowStock.export'));
    expect(audits).toHaveLength(1);
  });

  it('still names a default supplier that was deactivated', async () => {
    const url = `/api/masters/suppliers/${supplier.id}`;
    expectStatus(await admin.browser.post(`${url}/deactivate`), 200);
    expect((await lowStock('?q=split')).items[0]?.defaultSupplier?.code).toBe('SUP-LOW');
  });

  it("shows only the session company's items", async () => {
    expect(await count(other)).toBe(0);
    expect(await lowStock('', other)).toMatchObject({ total: 0, items: [] });
  });

  it('needs inventory.lowStock.view for the list AND the badge count', async () => {
    await addRole(admin, 'Low Viewer', ['inventory.lowStock.view']);
    await addRole(admin, 'No Low', ['inventory.stockOnHand.view']);
    const viewer = await signInWithRole(app, admin, 'Low Viewer');
    const outsider = await signInWithRole(app, admin, 'No Low');
    expect((await viewer.browser.get(`${BASE}/count`)).statusCode).toBe(200);
    expect((await viewer.browser.get(`${BASE}/export`)).statusCode).toBe(403);
    expect((await outsider.browser.get(BASE)).statusCode).toBe(403);
    expect((await outsider.browser.get(`${BASE}/count`)).statusCode).toBe(403);
  });
});

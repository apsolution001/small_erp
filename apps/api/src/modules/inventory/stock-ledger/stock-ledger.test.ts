/**
 * Stock Ledger report: rows oldest first with running balance, the opening balance before a date
 * range, warehouse and date filters, document number + type per row (a cancelled document's
 * reversal shows its number), paging and descending order keep each row's balance, item /
 * warehouse / date validation, Excel export (opening balance row, audited), isolation and
 * permissions.
 */
import { stockLedgerResponseSchema } from '@erp/shared';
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
import {
  addRole,
  expectStatus,
  fieldsOf,
  inventoryKit,
  type InventoryKit,
} from '../test-support.js';

const BASE = '/api/inventory/stock-ledger';

describe.skipIf(testDatabaseUrl() === null)('stock ledger report (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let otherKit: InventoryKit;
  let rod: string;
  let opsNumber: string;
  let outNumber: string;
  let yardNumber: string;
  let cancelledNumber: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Ledger Co');
    other = await signUpAdmin(app, 'Other Ledger Co');
    kit = await inventoryKit(admin);
    otherKit = await inventoryKit(other);

    rod = await kit.item('Ledger Rod');
    // Posted out of date order on purpose: the report orders by posting date.
    const yardIn = await kit.adjustment(
      kit.yard,
      [{ itemId: rod, qty: '5', direction: 'IN' }],
      '2026-11-20',
    );
    const ops = await kit.openingStock(kit.main, [{ itemId: rod, qty: '10' }], '2026-11-02');
    const out = await kit.adjustment(
      kit.main,
      [{ itemId: rod, qty: '3', direction: 'OUT' }],
      '2026-11-10',
    );
    const toCancel = await kit.adjustment(
      kit.main,
      [{ itemId: rod, qty: '1', direction: 'OUT' }],
      '2026-12-05',
    );
    expectStatus(await admin.browser.post(`/api/inventory/adjustments/${toCancel.id}/cancel`), 200);
    opsNumber = ops.number ?? '';
    outNumber = out.number ?? '';
    yardNumber = yardIn.number ?? '';
    cancelledNumber = toCancel.number ?? '';
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function ledger(query: string, as: SignedInUser = admin) {
    const response = await as.browser.get(`${BASE}?itemId=${rod}${query}`);
    expectStatus(response, 200);
    return stockLedgerResponseSchema.parse(response.json());
  }

  it('lists every row oldest first with the running balance and document numbers', async () => {
    const report = await ledger('');
    expect(report.item).toMatchObject({ id: rod, name: 'Ledger Rod', uomDecimals: 3 });
    expect(report.openingBalance).toBe('0.000');
    expect(report.total).toBe(5);
    expect(
      report.items.map((row) => [
        row.postingDate,
        row.documentType,
        row.documentNumber,
        row.warehouse.id,
        row.qtyIn,
        row.qtyOut,
        row.balance,
      ]),
    ).toEqual([
      ['2026-11-02', 'openingStock', opsNumber, kit.main, '10.000', '0.000', '10.000'],
      ['2026-11-10', 'stockAdjustment', outNumber, kit.main, '0.000', '3.000', '7.000'],
      ['2026-11-20', 'stockAdjustment', yardNumber, kit.yard, '5.000', '0.000', '12.000'],
      ['2026-12-05', 'stockAdjustment', cancelledNumber, kit.main, '0.000', '1.000', '11.000'],
      // The reversal of the cancelled adjustment: same number, original posting date.
      ['2026-12-05', 'stockAdjustment', cancelledNumber, kit.main, '1.000', '0.000', '12.000'],
    ]);
  });

  it('filters by warehouse (balance of that warehouse only)', async () => {
    const report = await ledger(`&warehouseId=${kit.main}`);
    expect(report.items.map((row) => row.balance)).toEqual(['10.000', '7.000', '6.000', '7.000']);
  });

  it('starts a date range from the balance before it', async () => {
    const report = await ledger('&dateFrom=2026-11-15');
    expect(report.openingBalance).toBe('7.000');
    expect(report.items.map((row) => row.balance)).toEqual(['12.000', '11.000', '12.000']);

    const main = await ledger(`&warehouseId=${kit.main}&dateFrom=2026-11-15&dateTo=2026-12-31`);
    expect(main.openingBalance).toBe('7.000');
    expect(main.items.map((row) => row.balance)).toEqual(['6.000', '7.000']);

    const november = await ledger('&dateTo=2026-11-30');
    expect(november.items.map((row) => row.postingDate)).toEqual([
      '2026-11-02',
      '2026-11-10',
      '2026-11-20',
    ]);
  });

  it('keeps each row balance across pages and in descending order', async () => {
    const page2 = await ledger('&pageSize=2&page=2');
    expect(page2).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(page2.items.map((row) => row.balance)).toEqual(['12.000', '11.000']);
    const newest = await ledger('&dir=desc&pageSize=2');
    expect(newest.items.map((row) => row.balance)).toEqual(['12.000', '11.000']);
    expect(newest.items[0]?.qtyIn).toBe('1.000');
  });

  it('validates item, warehouse and date range', async () => {
    const missing = await admin.browser.get(BASE);
    expect(fieldsOf(missing).map((f) => f.path)).toEqual(['itemId']);
    const foreignItem = await otherKit.item('Not Yours');
    const foreign = await admin.browser.get(
      `${BASE}?itemId=${foreignItem}&warehouseId=${otherKit.main}`,
    );
    expect(foreign.statusCode).toBe(400);
    expect(fieldsOf(foreign)).toEqual([
      expect.objectContaining({ path: 'itemId', code: 'reference_not_found' }),
      expect.objectContaining({ path: 'warehouseId', code: 'reference_not_found' }),
    ]);
    const reversed = await admin.browser.get(
      `${BASE}?itemId=${rod}&dateFrom=2026-12-01&dateTo=2026-11-01`,
    );
    expect(fieldsOf(reversed).map((f) => f.path)).toEqual(['dateTo']);
  });

  it('exports the opening balance and every row as Excel, audited', async () => {
    const response = await admin.browser.get(`${BASE}/export?itemId=${rod}&dateFrom=2026-11-15`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(response.headers['content-disposition']).toMatch(
      /attachment; filename="stock-ledger-.+-\d{4}-\d{2}-\d{2}\.xlsx"/,
    );
    const rows = await readXlsxRows(response.rawPayload);
    expect(rows[0]).toEqual([
      'Date',
      'Document',
      'Number',
      'Warehouse',
      'Bin',
      'In',
      'Out',
      'Balance',
    ]);
    // The balance is a number cell ('7.000' reads back as 7); the blank In / Out stay empty.
    expect(rows[1]).toEqual(['2026-11-15', 'Opening balance', '', '', '', '', '', '7']);
    expect(rows).toHaveLength(5);
    expect(rows[2]?.slice(1, 3)).toEqual(['Stock Adjustment', yardNumber]);
    const [audit] = await tdb.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'inventory.stockLedger.export'));
    expect(audit).toMatchObject({ entityId: rod, changes: { rows: 3 } });
  });

  it("isolates companies: another company's item is not found, its own ledger is empty", async () => {
    const response = await other.browser.get(`${BASE}?itemId=${rod}`);
    expect(fieldsOf(response).map((f) => f.code)).toEqual(['reference_not_found']);
    const own = await otherKit.item('Own Item');
    const empty = await other.browser.get(`${BASE}?itemId=${own}`);
    expect(stockLedgerResponseSchema.parse(empty.json())).toMatchObject({
      total: 0,
      items: [],
      openingBalance: '0.000',
    });
  });

  it('needs inventory.stockLedger.view (and .export for the Excel file)', async () => {
    await addRole(admin, 'Ledger Viewer', ['inventory.stockLedger.view']);
    await addRole(admin, 'No Ledger', ['inventory.stockOnHand.view']);
    const viewer = await signInWithRole(app, admin, 'Ledger Viewer');
    const outsider = await signInWithRole(app, admin, 'No Ledger');
    expect((await viewer.browser.get(`${BASE}?itemId=${rod}`)).statusCode).toBe(200);
    expect((await viewer.browser.get(`${BASE}/export?itemId=${rod}`)).statusCode).toBe(403);
    expect((await outsider.browser.get(`${BASE}?itemId=${rod}`)).statusCode).toBe(403);
  });
});

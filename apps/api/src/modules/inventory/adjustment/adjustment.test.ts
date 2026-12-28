/**
 * Stock Adjustment: draft life, fixed reason list, one line per item (a remove cannot hide behind
 * an add), unit decimals, posting (ADJ number, IN and OUT), the negative-stock block, cancelling
 * (reversal both ways, blocked when an add was used), list filters, export, isolation,
 * permissions, audit rows and the ledger = balance rule.
 */
import {
  stockAdjustmentListResponseSchema,
  stockAdjustmentSchema,
  type StockAdjustment,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, stockBalances, stockLedger } from '../../../db/schema/index.js';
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
  ADJUSTMENT_URL as BASE,
  addRole,
  errorOf,
  expectStatus,
  fieldsOf,
  inventoryKit,
  type AdjustmentLineBody,
  type AdjustmentReasonKey,
  type InventoryKit,
} from '../test-support.js';

describe.skipIf(testDatabaseUrl() === null)('stock adjustment (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  let kit: InventoryKit;
  let otherKit: InventoryKit;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Adjust Co');
    other = await signUpAdmin(app, 'Other Adjust Co');
    kit = await inventoryKit(admin);
    otherKit = await inventoryKit(other);
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, admin.session.company.id)).toEqual([]);
    expect(await balanceDrift(tdb.db, other.session.company.id)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  function body(
    lines: AdjustmentLineBody[],
    overrides: { warehouseId?: string; documentDate?: string; reason?: AdjustmentReasonKey } = {},
  ) {
    return {
      documentDate: overrides.documentDate ?? '2026-11-20',
      warehouseId: overrides.warehouseId ?? kit.main,
      reason: overrides.reason ?? 'COUNT_DIFFERENCE',
      lines,
    };
  }

  async function draft(
    lines: AdjustmentLineBody[],
    overrides: Parameters<typeof body>[1] = {},
  ): Promise<StockAdjustment> {
    const response = await admin.browser.post(BASE, body(lines, overrides));
    expectStatus(response, 201);
    return stockAdjustmentSchema.parse(response.json());
  }

  const post = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/post`);
  const cancel = (id: string, as: SignedInUser = admin) => as.browser.post(`${BASE}/${id}/cancel`);
  const patch = (id: string, payload: object, as: SignedInUser = admin) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload });
  const remove = (id: string, as: SignedInUser = admin) =>
    as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

  async function balance(itemId: string, warehouseId: string = kit.main): Promise<string> {
    const [row] = await tdb.db
      .select({ qty: stockBalances.qty })
      .from(stockBalances)
      .where(and(eq(stockBalances.itemId, itemId), eq(stockBalances.warehouseId, warehouseId)));
    return row?.qty ?? '0.000';
  }

  async function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('drafts and line rules', () => {
    it('creates, edits and deletes a draft (audited); no stock moves', async () => {
      const a = await kit.item('Adj Draft A');
      const b = await kit.item('Adj Draft B');
      const created = await draft([{ itemId: a, qty: '3', direction: 'IN' }], {
        reason: 'DAMAGE',
      });
      expect(created).toMatchObject({
        status: 'DRAFT',
        number: null,
        reason: 'DAMAGE',
        lines: [{ lineNo: 1, direction: 'IN', qty: '3.000', item: { id: a } }],
      });
      const edited = await patch(
        created.id,
        body(
          [
            { itemId: a, qty: '1', direction: 'OUT' },
            { itemId: b, qty: '2', direction: 'IN' },
          ],
          { reason: 'EXPIRED' },
        ),
      );
      expectStatus(edited, 200);
      expect(stockAdjustmentSchema.parse(edited.json())).toMatchObject({
        reason: 'EXPIRED',
        lines: [
          { direction: 'OUT', item: { id: a } },
          { direction: 'IN', item: { id: b } },
        ],
      });
      const rows = await tdb.db
        .select()
        .from(stockLedger)
        .where(eq(stockLedger.documentId, created.id));
      expect(rows).toEqual([]);
      expect((await remove(created.id)).statusCode).toBe(204);
      expect(await audits('inventory.adjustment.create', created.id)).toHaveLength(1);
      expect(await audits('inventory.adjustment.update', created.id)).toHaveLength(1);
      expect(await audits('inventory.adjustment.delete', created.id)).toHaveLength(1);
    });

    it('accepts only the fixed reasons and directions', async () => {
      const item = await kit.item('Reason Item');
      const bad = await admin.browser.post(BASE, {
        ...body([{ itemId: item, qty: '1', direction: 'IN' }]),
        reason: 'THEFT',
        lines: [{ itemId: item, qty: '1', direction: 'UP' }],
      });
      expect(bad.statusCode).toBe(400);
      expect(fieldsOf(bad).map((f) => f.path)).toEqual(
        expect.arrayContaining(['reason', 'lines.0.direction']),
      );
    });

    it('refuses the same item on two lines, even as add + remove', async () => {
      const item = await kit.item('Twice Item');
      const response = await admin.browser.post(
        BASE,
        body([
          { itemId: item, qty: '10', direction: 'IN' },
          { itemId: item, qty: '10', direction: 'OUT' },
        ]),
      );
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.1.itemId', code: 'duplicate_item' }),
      ]);
    });

    it('refuses more decimals than the unit allows, and foreign / inactive references', async () => {
      const boxes = await kit.item('Boxes', { uom: 'NOS' });
      const foreign = await otherKit.item('Foreign Adj');
      const response = await admin.browser.post(
        BASE,
        body([{ itemId: boxes, qty: '0.5', direction: 'IN' }]),
      );
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'lines.0.qty', code: 'too_many_decimals' }),
      ]);
      const refs = await admin.browser.post(
        BASE,
        body([{ itemId: foreign, qty: '1', direction: 'IN' }], {
          warehouseId: await kit.warehouse('Shut', false),
        }),
      );
      expect(fieldsOf(refs)).toEqual([
        expect.objectContaining({ path: 'warehouseId', code: 'reference_inactive' }),
      ]);
      const foreignLine = await admin.browser.post(
        BASE,
        body([{ itemId: foreign, qty: '1', direction: 'IN' }]),
      );
      expect(fieldsOf(foreignLine)).toEqual([
        expect.objectContaining({ path: 'lines.0.itemId', code: 'reference_not_found' }),
      ]);
    });
  });

  describe('posting', () => {
    it('posts adds and removes with an ADJ number of the document month, audited', async () => {
      const add = await kit.item('Add Item');
      const take = await kit.item('Take Item');
      await kit.openingStock(kit.main, [{ itemId: take, qty: '10' }]);
      const created = await draft(
        [
          { itemId: add, qty: '4', direction: 'IN' },
          { itemId: take, qty: '3', direction: 'OUT' },
        ],
        { documentDate: '2026-11-21' },
      );
      const posted = await post(created.id);
      expectStatus(posted, 200);
      const result = stockAdjustmentSchema.parse(posted.json());
      expect(result.status).toBe('POSTED');
      expect(result.number).toMatch(/^ADJ-1126-\d{4}$/);
      expect(await balance(add)).toBe('4.000');
      expect(await balance(take)).toBe('7.000');
      expect(await audits('inventory.adjustment.post', created.id)).toHaveLength(1);

      for (const response of [
        await post(created.id),
        await patch(created.id, body([{ itemId: add, qty: '1', direction: 'IN' }])),
        await remove(created.id),
      ]) {
        expect(response.statusCode).toBe(409);
      }
    });

    it('blocks a remove that would make stock negative: nothing posted, no number used', async () => {
      const scarce = await kit.item('Scarce Item');
      await kit.openingStock(kit.main, [{ itemId: scarce, qty: '2' }]);
      const first = await kit.adjustment(
        kit.main,
        [{ itemId: scarce, qty: '1', direction: 'IN' }],
        '2026-02-01',
      );
      expect(first.number).toBe('ADJ-0226-0000');

      const tooMuch = await draft([{ itemId: scarce, qty: '3.5', direction: 'OUT' }], {
        documentDate: '2026-02-02',
      });
      const refused = await post(tooMuch.id);
      expect(refused.statusCode).toBe(422);
      const error = errorOf(refused);
      expect(error.code).toBe('insufficient_stock');
      expect(error.message).toContain('Only 3');
      expect(error.details?.shortages).toEqual([
        expect.objectContaining({ itemId: scarce, available: '3.000', paths: ['lines.0'] }),
      ]);
      expect(await balance(scarce)).toBe('3.000');
      const reread = stockAdjustmentSchema.parse(
        (await admin.browser.get(`${BASE}/${tooMuch.id}`)).json(),
      );
      expect(reread).toMatchObject({ status: 'DRAFT', number: null });

      const next = await kit.adjustment(
        kit.main,
        [{ itemId: scarce, qty: '3', direction: 'OUT' }],
        '2026-02-03',
      );
      expect(next.number).toBe('ADJ-0226-0001');
      expect(await balance(scarce)).toBe('0.000');
    });

    it('blocks a remove of an item that never had stock in that warehouse', async () => {
      const never = await kit.item('Never Stocked');
      const created = await draft([{ itemId: never, qty: '1', direction: 'OUT' }], {
        warehouseId: kit.yard,
      });
      const refused = await post(created.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).code).toBe('insufficient_stock');
    });
  });

  describe('cancelling', () => {
    it('cancelling a remove puts the stock back; cancelling an add takes it out', async () => {
      const item = await kit.item('Cancel Both');
      await kit.openingStock(kit.main, [{ itemId: item, qty: '10' }]);
      const removeDoc = await kit.adjustment(kit.main, [
        { itemId: item, qty: '4', direction: 'OUT' },
      ]);
      const addDoc = await kit.adjustment(kit.main, [{ itemId: item, qty: '1', direction: 'IN' }]);
      expect(await balance(item)).toBe('7.000');
      expectStatus(await cancel(removeDoc.id), 200);
      expect(await balance(item)).toBe('11.000');
      const cancelled = await cancel(addDoc.id);
      expectStatus(cancelled, 200);
      expect(stockAdjustmentSchema.parse(cancelled.json()).status).toBe('CANCELLED');
      expect(await balance(item)).toBe('10.000');
      expect(await audits('inventory.adjustment.cancel', addDoc.id)).toHaveLength(1);
      expect((await cancel(addDoc.id)).statusCode).toBe(409);
    });

    it('refuses to cancel an add whose stock was already used (insufficient_stock)', async () => {
      const item = await kit.item('Used Add');
      const addDoc = await kit.adjustment(kit.main, [{ itemId: item, qty: '5', direction: 'IN' }]);
      await kit.adjustment(kit.main, [{ itemId: item, qty: '2', direction: 'OUT' }]);
      const refused = await cancel(addDoc.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).code).toBe('insufficient_stock');
      expect(await balance(item)).toBe('3.000');
    });

    it('refuses to cancel a draft', async () => {
      const created = await draft([
        { itemId: await kit.item('Draft Adj'), qty: '1', direction: 'IN' },
      ]);
      expect((await cancel(created.id)).statusCode).toBe(409);
    });
  });

  describe('list, export, isolation, permissions', () => {
    it('filters by reason, status, warehouse and dates; exports with labels, audited', async () => {
      const item = await kit.item('Listed Adj');
      const expired = await kit.adjustment(
        kit.yard,
        [{ itemId: item, qty: '1', direction: 'IN' }],
        '2026-09-15',
        'EXPIRED',
      );
      const page = stockAdjustmentListResponseSchema.parse(
        (
          await admin.browser.get(
            `${BASE}?reason=EXPIRED&status=POSTED&warehouseId=${kit.yard}&dateFrom=2026-09-01&dateTo=2026-09-30`,
          )
        ).json(),
      );
      expect(page.items.map((row) => row.id)).toEqual([expired.id]);
      expect(page.items[0]).toMatchObject({ reason: 'EXPIRED', warehouse: { id: kit.yard } });

      const exported = await admin.browser.get(`${BASE}/export?reason=EXPIRED`);
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(
        /attachment; filename="stock-adjustments-\d{4}-\d{2}-\d{2}\.xlsx"/,
      );
      const rows = await readXlsxRows(exported.rawPayload);
      expect(rows[0]).toEqual(['Number', 'Date', 'Warehouse', 'Reason', 'Status', 'Notes']);
      const expiredRow = rows.find((row) => row[0] === expired.number);
      expect(expiredRow?.[3]).toBe('Expired');
      const exports = await tdb.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'inventory.adjustment.export'));
      expect(exports).toHaveLength(1);
    });

    it("never shows or touches another company's adjustment (404)", async () => {
      const mine = await draft([{ itemId: await kit.item('Mine Adj'), qty: '1', direction: 'IN' }]);
      const theirs = await otherKit.item('Theirs Adj');
      const otherBody = {
        ...body([{ itemId: theirs, qty: '1', direction: 'IN' }]),
        warehouseId: otherKit.main,
      };
      for (const response of [
        await other.browser.get(`${BASE}/${mine.id}`),
        await post(mine.id, other),
        await cancel(mine.id, other),
        await remove(mine.id, other),
        await patch(mine.id, otherBody, other),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const list = stockAdjustmentListResponseSchema.parse((await other.browser.get(BASE)).json());
      expect(list.items.map((row) => row.id)).not.toContain(mine.id);
    });

    it('checks each action against its own permission', async () => {
      await addRole(admin, 'Adj Clerk', [
        'inventory.adjustment.view',
        'inventory.adjustment.create',
      ]);
      const clerk = await signInWithRole(app, admin, 'Adj Clerk');
      const item = await kit.item('Perm Adj');
      const created = await clerk.browser.post(
        BASE,
        body([{ itemId: item, qty: '1', direction: 'IN' }]),
      );
      expectStatus(created, 201);
      const { id } = stockAdjustmentSchema.parse(created.json());
      expect(
        (await patch(id, body([{ itemId: item, qty: '2', direction: 'IN' }]), clerk)).statusCode,
      ).toBe(403);
      expect((await remove(id, clerk)).statusCode).toBe(403);
      expect((await post(id, clerk)).statusCode).toBe(403);
      expect((await clerk.browser.get(`${BASE}/export`)).statusCode).toBe(403);
      expectStatus(await post(id), 200);
      expect((await cancel(id, clerk)).statusCode).toBe(403);
    });
  });
});

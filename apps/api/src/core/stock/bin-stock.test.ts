/**
 * Bins in the stock engine against the real database: bin required / refused by the warehouse's
 * "Uses bins", bin of another warehouse or company, inactive bin, negative stock per bin, bin-to-bin
 * movement, exact reversal, concurrency per bin and the ledger = balance rule with bins.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { signUpAdmin } from '../../modules/settings/users/test-support.js';
import { isAppError, type AppError } from '../http/app-error.js';
import { withTenant } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { postStock, reverseStock, stockOnHand } from './stock.service.js';
import type { StockLine, StockPosting, StockShortage } from './stock.types.js';
import {
  balanceDrift,
  seedBin,
  seedItem,
  seedUom,
  seedWarehouse,
  type SeedActor,
} from './test-support.js';

async function caught(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (isAppError(error)) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

function fieldsOf(error: AppError): { path: string; code: string }[] {
  return (error.details?.fields as { path: string; code: string }[]).map(({ path, code }) => ({
    path,
    code,
  }));
}

describe.skipIf(testDatabaseUrl() === null)(
  'stock engine with bins (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let a: SeedActor;
    let b: SeedActor;
    let kg: string;
    let plain: string;
    let racked: string;
    let other: string;
    let a1: string;
    let a2: string;
    let otherBin: string;
    let itemNo = 0;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ deps: { db: tdb.handle } });
      const adminA = await signUpAdmin(app, 'Bins A');
      const adminB = await signUpAdmin(app, 'Bins B');
      a = { companyId: adminA.session.company.id, userId: adminA.session.user.id };
      b = { companyId: adminB.session.company.id, userId: adminB.session.user.id };
      kg = await seedUom(tdb.db, a, 'KG');
      plain = await seedWarehouse(tdb.db, a, { code: 'WH-0001', name: 'Main Store' });
      racked = await seedWarehouse(tdb.db, a, { code: 'WH-0002', name: 'Racks', usesBins: true });
      other = await seedWarehouse(tdb.db, a, { code: 'WH-0003', name: 'Other', usesBins: true });
      a1 = await seedBin(tdb.db, a, { warehouseId: racked, code: 'A-01' });
      a2 = await seedBin(tdb.db, a, { warehouseId: racked, code: 'A-02' });
      otherBin = await seedBin(tdb.db, a, { warehouseId: other, code: 'B-01' });
    }, DB_HOOK_TIMEOUT_MS);

    afterEach(async () => {
      expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    });

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const newItem = async (name = 'Steel Rod') => {
      itemNo += 1;
      return seedItem(tdb.db, a, {
        code: `ITEM-${String(itemNo).padStart(4, '0')}`,
        name,
        uomId: kg,
      });
    };

    const line = (
      itemId: string,
      warehouseId: string,
      binId: string | null,
      qty: string,
      direction: 'IN' | 'OUT',
    ): StockLine => ({ itemId, warehouseId, binId, qty, direction, lineId: randomUUID() });

    const posting = (
      documentType: StockPosting['documentType'],
      lines: StockLine[],
      actor: SeedActor = a,
    ): StockPosting => ({
      documentType,
      documentId: randomUUID(),
      postingDate: '2026-12-15',
      userId: actor.userId,
      lines,
    });

    const post = (p: StockPosting, actor: SeedActor = a) =>
      withTenant(tdb.db, actor.companyId, (t) => postStock(t, p));
    const onHand = (itemId: string, warehouseId: string, binId?: string | null) =>
      withTenant(tdb.db, a.companyId, (t) =>
        stockOnHand(
          t,
          binId === undefined ? { itemId, warehouseId } : { itemId, warehouseId, binId },
        ),
      );

    it('requires a bin in a warehouse that uses bins', async () => {
      const rod = await newItem();
      const error = await caught(
        post(posting('goodsReceipt', [line(rod, racked, null, '5', 'IN')])),
      );
      expect(error.code).toBe('validation_failed');
      expect(fieldsOf(error)).toEqual([{ path: 'lines.0.binId', code: 'bin_required' }]);
    });

    it('refuses a bin in a warehouse without bins', async () => {
      const rod = await newItem();
      const error = await caught(post(posting('goodsReceipt', [line(rod, plain, a1, '5', 'IN')])));
      expect(fieldsOf(error)).toEqual([{ path: 'lines.0.binId', code: 'bin_not_allowed' }]);
    });

    it('refuses a bin of another warehouse or another company (as not found)', async () => {
      const rod = await newItem();
      const wrongWarehouse = await caught(
        post(posting('goodsReceipt', [line(rod, racked, otherBin, '5', 'IN')])),
      );
      expect(fieldsOf(wrongWarehouse)).toEqual([
        { path: 'lines.0.binId', code: 'reference_not_found' },
      ]);
      const theirs = await seedWarehouse(tdb.db, b, { code: 'WH-0001', name: 'B', usesBins: true });
      const theirBin = await seedBin(tdb.db, b, { warehouseId: theirs, code: 'A-01' });
      const foreign = await caught(
        post(posting('goodsReceipt', [line(rod, racked, theirBin, '5', 'IN')])),
      );
      expect(fieldsOf(foreign)).toEqual([{ path: 'lines.0.binId', code: 'reference_not_found' }]);
    });

    it('refuses an inactive bin for new stock work', async () => {
      const rod = await newItem();
      const shut = await seedBin(tdb.db, a, { warehouseId: racked, code: 'Z-99', isActive: false });
      const error = await caught(
        post(posting('goodsReceipt', [line(rod, racked, shut, '5', 'IN')])),
      );
      expect(fieldsOf(error)).toEqual([{ path: 'lines.0.binId', code: 'reference_inactive' }]);
    });

    it('keeps stock per bin and blocks negative stock per bin, naming the bin', async () => {
      const rod = await newItem('Bolt');
      await post(posting('goodsReceipt', [line(rod, racked, a1, '10', 'IN')]));
      expect(await onHand(rod, racked, a1)).toBe('10.000');
      expect(await onHand(rod, racked, a2)).toBe('0.000');
      expect(await onHand(rod, racked)).toBe('10.000');

      // The warehouse holds 10, but bin A-02 holds none.
      const error = await caught(
        post(posting('deliveryChallan', [line(rod, racked, a2, '1', 'OUT')])),
      );
      expect(error.code).toBe('insufficient_stock');
      expect(error.message).toBe('Only 0 KG of Bolt in Racks, bin A-02.');
      const [shortage] = error.details?.shortages as StockShortage[];
      expect(shortage).toMatchObject({ binId: a2, binCode: 'A-02', warehouseId: racked });

      await post(posting('deliveryChallan', [line(rod, racked, a1, '4', 'OUT')]));
      expect(await onHand(rod, racked, a1)).toBe('6.000');
    });

    it('moves stock bin to bin inside one warehouse and reverses it exactly', async () => {
      const rod = await newItem('Pipe');
      await post(posting('openingStock', [line(rod, racked, a1, '8', 'IN')]));
      const move = posting('stockTransfer', [
        line(rod, racked, a1, '3', 'OUT'),
        line(rod, racked, a2, '3', 'IN'),
      ]);
      await post(move);
      expect(await onHand(rod, racked, a1)).toBe('5.000');
      expect(await onHand(rod, racked, a2)).toBe('3.000');
      await withTenant(tdb.db, a.companyId, (t) =>
        reverseStock(t, {
          documentType: 'stockTransfer',
          documentId: move.documentId,
          userId: a.userId,
        }),
      );
      expect(await onHand(rod, racked, a1)).toBe('8.000');
      expect(await onHand(rod, racked, a2)).toBe('0.000');
    });

    it('keeps one "no bin" balance per item in a warehouse without bins', async () => {
      const rod = await newItem('Nut');
      await post(posting('goodsReceipt', [line(rod, plain, null, '2', 'IN')]));
      await post(posting('goodsReceipt', [line(rod, plain, null, '3', 'IN')]));
      expect(await onHand(rod, plain, null)).toBe('5.000');
      const rows = await withTenant(tdb.db, a.companyId, (t) =>
        t.tx.execute<{ n: string }>(
          sql`select count(*)::text as n from stock_balances where item_id = ${rod}`,
        ),
      );
      expect(rows[0]?.n).toBe('1');
    });

    it('parallel OUTs from one bin: exactly as many succeed as the bin covers', async () => {
      const rod = await newItem('Washer');
      await post(
        posting('goodsReceipt', [
          line(rod, racked, a1, '3', 'IN'),
          line(rod, racked, a2, '100', 'IN'),
        ]),
      );
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          post(posting('deliveryChallan', [line(rod, racked, a1, '1', 'OUT')])),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      expect(await onHand(rod, racked, a1)).toBe('0.000');
      expect(await onHand(rod, racked, a2)).toBe('100.000');
    });
  },
);

/**
 * The stock engine against the real database: posting, negative-stock block (with netting),
 * reversal, edit (replace), references, company isolation, concurrency and the ledger = balance
 * rule.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pgErrorOf } from '../../db/pg-errors.js';
import { items, stockLedger } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { signUpAdmin } from '../../modules/settings/users/test-support.js';
import { AppError, isAppError } from '../http/app-error.js';
import { withTenant } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { BALANCE_NOT_NEGATIVE_CHECK, translateBalanceError } from './stock-shortage.js';
import { postStock, replaceStock, reverseStock, stockOnHand } from './stock.service.js';
import type { StockLine, StockPosting, StockShortage } from './stock.types.js';
import { balanceDrift, seedItem, seedUom, seedWarehouse, type SeedActor } from './test-support.js';

function appErrorWith(code: string) {
  return (error: unknown): boolean => isAppError(error) && error.code === code;
}

function shortagesOf(error: unknown): StockShortage[] {
  if (!(error instanceof AppError)) throw new Error('not an AppError', { cause: error });
  return error.details?.shortages as StockShortage[];
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe.skipIf(testDatabaseUrl() === null)('stock engine (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SeedActor;
  let b: SeedActor;
  let kg: string;
  let main: string;
  let yard: string;
  let itemNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    const adminA = await signUpAdmin(app, 'Stock A');
    const adminB = await signUpAdmin(app, 'Stock B');
    a = { companyId: adminA.session.company.id, userId: adminA.session.user.id };
    b = { companyId: adminB.session.company.id, userId: adminB.session.user.id };
    kg = await seedUom(tdb.db, a, 'KG');
    main = await seedWarehouse(tdb.db, a, { code: 'WH-0001', name: 'Main Store' });
    yard = await seedWarehouse(tdb.db, a, { code: 'WH-0002', name: 'Yard' });
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    // The balance table may never drift from the ledger, whatever a test did.
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const newItem = async (name = 'Steel Rod', isActive = true) => {
    itemNo += 1;
    const code = `ITEM-${String(itemNo).padStart(4, '0')}`;
    return seedItem(tdb.db, a, { code, name, uomId: kg, isActive });
  };

  const line = (
    itemId: string,
    warehouseId: string,
    qty: string,
    direction: 'IN' | 'OUT',
  ): StockLine => ({ itemId, warehouseId, qty, direction, lineId: randomUUID() });

  const posting = (
    documentType: StockPosting['documentType'],
    lines: StockLine[],
    documentId: string = randomUUID(),
    actor: SeedActor = a,
  ): StockPosting => ({
    documentType,
    documentId,
    postingDate: '2026-12-09',
    userId: actor.userId,
    lines,
  });

  const post = (p: StockPosting, actor: SeedActor = a) =>
    withTenant(tdb.db, actor.companyId, (t) => postStock(t, p));
  const onHand = (itemId: string, warehouseId?: string, actor: SeedActor = a) =>
    withTenant(tdb.db, actor.companyId, (t) =>
      stockOnHand(t, warehouseId === undefined ? { itemId } : { itemId, warehouseId }),
    );
  const ledgerOf = (documentId: string) =>
    withTenant(tdb.db, a.companyId, (t) =>
      t.tx
        .select({
          qtyIn: stockLedger.qtyIn,
          qtyOut: stockLedger.qtyOut,
          postingDate: stockLedger.postingDate,
          createdBy: stockLedger.createdBy,
        })
        .from(stockLedger)
        .where(and(eq(stockLedger.companyId, t.companyId), eq(stockLedger.documentId, documentId))),
    );

  it('posts IN and OUT, writes one ledger row per line and returns the new balances', async () => {
    const rod = await newItem();
    const grn = posting('goodsReceipt', [line(rod, main, '10', 'IN')]);
    const result = await post(grn);
    expect(result).toEqual({
      ledgerRows: 1,
      balances: [{ itemId: rod, warehouseId: main, binId: null, qty: '10.000' }],
    });
    expect(await ledgerOf(grn.documentId)).toEqual([
      { qtyIn: '10.000', qtyOut: '0.000', postingDate: '2026-12-09', createdBy: a.userId },
    ]);
    await post(posting('deliveryChallan', [line(rod, main, '4.5', 'OUT')]));
    expect(await onHand(rod, main)).toBe('5.500');
  });

  it('keeps 3-decimal quantities exact (no float drift)', async () => {
    const wire = await newItem('Wire');
    await post(
      posting('goodsReceipt', [line(wire, main, '0.1', 'IN'), line(wire, main, '0.2', 'IN')]),
    );
    await post(posting('deliveryChallan', [line(wire, main, '0.3', 'OUT')]));
    expect(await onHand(wire, main)).toBe('0.000');
  });

  it('blocks negative stock with a clear message and rolls the whole save back', async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '4', 'IN')]));
    const dc = posting('deliveryChallan', [line(rod, main, '6', 'OUT')]);
    const error = await caught(post(dc));
    expect(appErrorWith('insufficient_stock')(error)).toBe(true);
    expect((error as AppError).statusCode).toBe(422);
    expect((error as AppError).message).toBe('Only 4 KG of Steel Rod in Main Store.');
    const shortages = shortagesOf(error);
    expect(shortages[0]?.itemCode).toMatch(/^ITEM-\d{4}$/);
    expect(shortages).toEqual([
      {
        itemId: rod,
        itemCode: shortages[0]?.itemCode,
        itemName: 'Steel Rod',
        uom: 'KG',
        warehouseId: main,
        warehouseCode: 'WH-0001',
        warehouseName: 'Main Store',
        binId: null,
        binCode: null,
        available: '4.000',
        requested: '6.000',
        paths: ['lines.0'],
      },
    ]);
    expect(await ledgerOf(dc.documentId)).toEqual([]);
    expect(await onHand(rod, main)).toBe('4.000');
  });

  it('blocks OUT from an item + warehouse that never had stock', async () => {
    const rod = await newItem('Bolt');
    const error = await caught(post(posting('deliveryChallan', [line(rod, yard, '1', 'OUT')])));
    expect((error as AppError).message).toBe('Only 0 KG of Bolt in Yard.');
  });

  it('nets lines of the same item + warehouse for the check', async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '5', 'IN')]));
    // Two OUT lines of 3 each: 6 > 5 even though each line alone fits.
    const error = await caught(
      post(posting('deliveryChallan', [line(rod, main, '3', 'OUT'), line(rod, main, '3', 'OUT')])),
    );
    expect(shortagesOf(error)[0]).toMatchObject({
      available: '5.000',
      requested: '6.000',
      paths: ['lines.0', 'lines.1'],
    });
    // IN 2 and OUT 7 in one document: net −5 fits exactly.
    await post(
      posting('stockAdjustment', [line(rod, main, '2', 'IN'), line(rod, main, '7', 'OUT')]),
    );
    expect(await onHand(rod, main)).toBe('0.000');
  });

  it('a transfer moves stock between warehouses in one transaction', async () => {
    const rod = await newItem();
    await post(posting('openingStock', [line(rod, main, '8', 'IN')]));
    await post(posting('stockTransfer', [line(rod, main, '3', 'OUT'), line(rod, yard, '3', 'IN')]));
    expect(await onHand(rod, main)).toBe('5.000');
    expect(await onHand(rod, yard)).toBe('3.000');
    expect(await onHand(rod)).toBe('8.000');
    // A transfer of more than the source holds fails as a whole: the IN side is not kept.
    await expect(
      post(posting('stockTransfer', [line(rod, main, '6', 'OUT'), line(rod, yard, '6', 'IN')])),
    ).rejects.toSatisfy(appErrorWith('insufficient_stock'));
    expect(await onHand(rod, yard)).toBe('3.000');
  });

  it('reverses a document; reversing again changes nothing', async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '10', 'IN')]));
    const dc = posting('deliveryChallan', [line(rod, main, '4', 'OUT')]);
    await post(dc);
    const reversal = {
      documentType: 'deliveryChallan' as const,
      documentId: dc.documentId,
      userId: a.userId,
    };
    const result = await withTenant(tdb.db, a.companyId, (t) => reverseStock(t, reversal));
    expect(result.ledgerRows).toBe(1);
    expect(await onHand(rod, main)).toBe('10.000');
    // The ledger keeps the history: the OUT row and its opposite IN row, same posting date.
    const rows = await ledgerOf(dc.documentId);
    expect(rows.map((r) => [r.qtyIn, r.qtyOut, r.postingDate]).sort()).toEqual([
      ['0.000', '4.000', '2026-12-09'],
      ['4.000', '0.000', '2026-12-09'],
    ]);
    const again = await withTenant(tdb.db, a.companyId, (t) => reverseStock(t, reversal));
    expect(again).toEqual({ ledgerRows: 0, balances: [] });
    expect(await onHand(rod, main)).toBe('10.000');
  });

  it('cannot reverse a GRN whose stock was already delivered', async () => {
    const rod = await newItem();
    const grn = posting('goodsReceipt', [line(rod, main, '10', 'IN')]);
    await post(grn);
    await post(posting('deliveryChallan', [line(rod, main, '7', 'OUT')]));
    const error = await caught(
      withTenant(tdb.db, a.companyId, (t) =>
        reverseStock(t, {
          documentType: 'goodsReceipt',
          documentId: grn.documentId,
          userId: a.userId,
        }),
      ),
    );
    expect(shortagesOf(error)[0]).toMatchObject({
      available: '3.000',
      requested: '10.000',
      paths: [],
    });
    expect(await onHand(rod, main)).toBe('3.000');
  });

  it('an edit (replace) is checked as one net change', async () => {
    const rod = await newItem();
    const grn = posting('goodsReceipt', [line(rod, main, '10', 'IN')]);
    await post(grn);
    await post(posting('deliveryChallan', [line(rod, main, '8', 'OUT')]));
    const edit = (qty: string) =>
      withTenant(tdb.db, a.companyId, (t) =>
        replaceStock(t, { ...grn, lines: [line(rod, main, qty, 'IN')] }),
      );
    // Same quantity (e.g. only the rate changed): fine although only 2 are left.
    await edit('10');
    expect(await onHand(rod, main)).toBe('2.000');
    // 10 → 7 would take 3 more out of 2.
    const error = await caught(edit('7'));
    expect(shortagesOf(error)[0]).toMatchObject({ available: '2.000', requested: '3.000' });
    expect(await onHand(rod, main)).toBe('2.000');
    await edit('12');
    expect(await onHand(rod, main)).toBe('4.000');
  });

  it('refuses to post a document twice (an edit must use replaceStock)', async () => {
    const rod = await newItem();
    const grn = posting('goodsReceipt', [line(rod, main, '1', 'IN')]);
    await post(grn);
    await expect(post(grn)).rejects.toThrow(/already has stock posted/);
    expect(await onHand(rod, main)).toBe('1.000');
  });

  it('new lines need an active item and warehouse of the company; reversal does not', async () => {
    const rod = await newItem();
    const grn = posting('goodsReceipt', [line(rod, main, '5', 'IN')]);
    await post(grn);
    await withTenant(tdb.db, a.companyId, (t) =>
      t.tx.update(items).set({ isActive: false }).where(eq(items.id, rod)),
    );
    const blocked = await caught(post(posting('goodsReceipt', [line(rod, main, '1', 'IN')])));
    expect(appErrorWith('validation_failed')(blocked)).toBe(true);
    expect((blocked as AppError).details).toMatchObject({
      fields: [{ path: 'lines.0.itemId', code: 'reference_inactive' }],
    });
    // Editing the GRN that already uses the item is allowed…
    await withTenant(tdb.db, a.companyId, (t) =>
      replaceStock(t, { ...grn, lines: [line(rod, main, '6', 'IN')] }),
    );
    // …and so is cancelling it.
    await withTenant(tdb.db, a.companyId, (t) =>
      reverseStock(t, {
        documentType: 'goodsReceipt',
        documentId: grn.documentId,
        userId: a.userId,
      }),
    );
    expect(await onHand(rod, main)).toBe('0.000');
    const inactiveWh = await seedWarehouse(tdb.db, a, {
      code: 'WH-0099',
      name: 'Closed',
      isActive: false,
    });
    const other = await newItem();
    await expect(
      post(posting('goodsReceipt', [line(other, inactiveWh, '1', 'IN')])),
    ).rejects.toSatisfy(appErrorWith('validation_failed'));
  });

  it('rejects invalid quantities as field errors', async () => {
    const rod = await newItem();
    for (const qty of ['0', '-1', '1.2345', 'abc', '']) {
      const error = await caught(post(posting('goodsReceipt', [line(rod, main, qty, 'IN')])));
      expect((error as AppError).details).toMatchObject({
        fields: [{ path: 'lines.0.qty', code: 'invalid_quantity' }],
      });
    }
  });

  it('only stock-moving documents may post', async () => {
    const rod = await newItem();
    const invoice = {
      ...posting('goodsReceipt', [line(rod, main, '1', 'IN')]),
      documentType: 'salesInvoice',
    } as unknown as StockPosting;
    await expect(post(invoice)).rejects.toThrow(/does not move stock/);
  });

  it("company B cannot use or see company A's items and stock", async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '5', 'IN')]));
    const error = await caught(
      post(posting('goodsReceipt', [line(rod, main, '1', 'IN')], randomUUID(), b), b),
    );
    expect((error as AppError).details).toMatchObject({
      fields: [
        { path: 'lines.0.itemId', code: 'reference_not_found' },
        { path: 'lines.0.warehouseId', code: 'reference_not_found' },
      ],
    });
    expect(await onHand(rod, undefined, b)).toBe('0.000');
    expect(await onHand(rod, main)).toBe('5.000');
  });

  it('two saves at the same moment cannot both take the last stock', async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '5', 'IN')]));

    // Save 1 posts and holds its transaction open; save 2 starts while save 1 holds the lock.
    let firstPosted!: () => void;
    const firstHasPosted = new Promise<void>((resolve) => (firstPosted = resolve));
    let commitFirst!: () => void;
    const firstMayCommit = new Promise<void>((resolve) => (commitFirst = resolve));
    const first = withTenant(tdb.db, a.companyId, async (t) => {
      await postStock(t, posting('deliveryChallan', [line(rod, main, '4', 'OUT')]));
      firstPosted();
      await firstMayCommit;
    });
    await firstHasPosted;
    const second = post(posting('deliveryChallan', [line(rod, main, '4', 'OUT')]));
    // Give save 2 time to reach the balance lock, then let save 1 commit.
    await new Promise((resolve) => setTimeout(resolve, 300));
    commitFirst();
    const [r1, r2] = await Promise.allSettled([first, second]);
    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    expect(r2.status === 'rejected' && appErrorWith('insufficient_stock')(r2.reason)).toBe(true);
    expect(await onHand(rod, main)).toBe('1.000');

    // And plain parallel saves: exactly as many succeed as the stock covers.
    await post(posting('goodsReceipt', [line(rod, main, '2', 'IN')]));
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        post(posting('deliveryChallan', [line(rod, main, '1', 'OUT')])),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await onHand(rod, main)).toBe('0.000');
  });

  it('parallel postings over the same items in different line order do not deadlock', async () => {
    const x = await newItem('X');
    const y = await newItem('Y');
    await post(posting('openingStock', [line(x, main, '100', 'IN'), line(y, main, '100', 'IN')]));
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, n) =>
        post(
          posting(
            'stockAdjustment',
            n % 2 === 0
              ? [line(x, main, '1', 'OUT'), line(y, main, '1', 'OUT')]
              : [line(y, main, '1', 'OUT'), line(x, main, '1', 'OUT')],
          ),
        ),
      ),
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await onHand(x, main)).toBe('94.000');
    expect(await onHand(y, main)).toBe('94.000');
  });

  it('the database CHECK is the second safety net and maps to insufficient_stock', async () => {
    const rod = await newItem();
    await post(posting('goodsReceipt', [line(rod, main, '1', 'IN')]));
    const error = await caught(
      withTenant(tdb.db, a.companyId, (t) =>
        t.tx.execute(
          sql`update stock_balances set qty = qty - 2 where item_id = ${rod} and warehouse_id = ${main}`,
        ),
      ),
    );
    expect(pgErrorOf(error)?.constraint).toBe(BALANCE_NOT_NEGATIVE_CHECK);
    expect(appErrorWith('insufficient_stock')(translateBalanceError(error))).toBe(true);
    expect(await onHand(rod, main)).toBe('1.000');
  });
});

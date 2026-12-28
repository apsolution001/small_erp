/**
 * Runs requests that need the same row lock in a KNOWN order (no test framework imports), to test
 * "at the same moment" without luck: the row is held locked, the first request is started and must
 * be waiting before the second one starts, then the lock is released. PostgreSQL serves the queue
 * in order.
 *
 *   const [first, second] = await inLockOrder(db, goodsReceiptLines, lineId, [postReturn, postBill]);
 *
 * Fails when a request finishes or goes on without waiting for the row: then nothing protects it.
 */
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import type {
  deliveryChallanLines,
  goodsReceiptLines,
  items,
  uoms,
} from '../../db/schema/index.js';

/** Below the test timeout, so a missing lock fails here, with this file's message. */
const WAIT_MS = 3_000;
const POLL_MS = 20;

/**
 * Sessions of this database waiting for a ROW lock. Other test files queue here on an advisory lock
 * (`test-database.ts`) and must not count. Read outside the transaction holding the row.
 */
async function waitingSessions(db: Db): Promise<number> {
  const [row] = await db.execute<{ waiting: number }>(sql`
    select count(*)::int as waiting from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'
       and wait_event in ('transactionid', 'tuple')`);
  return row?.waiting ?? 0;
}

async function untilWaiting(db: Db, count: number): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while ((await waitingSessions(db)) < count) {
    if (Date.now() > deadline) {
      throw new Error(`Request ${String(count)} did not wait for the locked row`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

export async function inLockOrder<T>(
  db: Db,
  table: typeof goodsReceiptLines | typeof deliveryChallanLines | typeof items | typeof uoms,
  rowId: string,
  requests: readonly (() => Promise<T>)[],
): Promise<T[]> {
  const started: Promise<T>[] = [];
  await db.transaction(async (tx) => {
    await tx.select({ id: table.id }).from(table).where(eq(table.id, rowId)).for('update');
    for (const request of requests) {
      started.push(request());
      await untilWaiting(db, started.length);
    }
  });
  return Promise.all(started);
}

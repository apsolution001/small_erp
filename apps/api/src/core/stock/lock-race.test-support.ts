/**
 * Test helpers for races between a stock posting and a change of a master (no test framework
 * imports): one side's transaction is held open until the other side really waits for a row lock in
 * PostgreSQL, so the order of the two is fixed and no test depends on a sleep.
 *
 *   const { during } = lockRaces(tdb, companyId);
 *   const answer = await during(postItsStock, () => admin.browser.post(`${url}/deactivate`));
 *
 * The app under test needs a pool of its own (`createDatabase`), so its requests truly overlap.
 */
import type { LightMyRequestResponse } from 'fastify';
import type { TestDatabase } from '../../db/testing/test-database.js';
import { withTenant, type TenantTx } from '../tenant/with-tenant.js';

export function lockRaces(tdb: TestDatabase, companyId: () => string) {
  /** Runs `work` and keeps its transaction open until the answered function is called. */
  async function holdOpen(work: (t: TenantTx) => Promise<unknown>): Promise<() => Promise<void>> {
    let commit!: () => void;
    const mayCommit = new Promise<void>((resolve) => (commit = resolve));
    let worked!: () => void;
    const hasWorked = new Promise<void>((resolve) => (worked = resolve));
    const done = withTenant(tdb.db, companyId(), async (t) => {
      await work(t);
      worked();
      await mayCommit;
    });
    await Promise.race([hasWorked, done]);
    return async () => {
      commit();
      await done;
    };
  }

  /** How many queries of this database wait for a row lock now. */
  async function waiting(): Promise<number> {
    const [row] = await tdb.sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
       where datname = current_database() and wait_event_type = 'Lock'
         and wait_event in ('transactionid', 'tuple')`;
    return row?.n ?? 0;
  }

  /** Waits until `count` queries wait for a row lock, or until `request` is finished. */
  async function untilItWaits(request: Promise<unknown>, count = 1): Promise<void> {
    const state: { finished: boolean } = { finished: false };
    const finish = () => {
      state.finished = true;
    };
    const settled = request.then(finish, finish);
    for (let tries = 0; tries < 200; tries += 1) {
      if (state.finished || (await waiting()) >= count) return;
      await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 25))]);
    }
    throw new Error('The request neither waited for a lock nor finished');
  }

  /** Sends `request` while `work` is uncommitted; answers once both are through. */
  async function during(
    work: (t: TenantTx) => Promise<unknown>,
    request: () => Promise<LightMyRequestResponse>,
  ): Promise<LightMyRequestResponse> {
    const commit = await holdOpen(work);
    const answer = request();
    try {
      await untilItWaits(answer);
    } finally {
      await commit();
    }
    return answer;
  }

  return { holdOpen, untilItWaits, during };
}

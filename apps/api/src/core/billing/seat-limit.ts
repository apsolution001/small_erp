/**
 * The seat rule (proposal §4, owner decisions 2026-12-15): seats = active users allowed. When every
 * seat is taken the organization cannot CREATE a user or REACTIVATE an inactive one (409
 * `seat_limit_reached`); inactive users don't take a seat, so deactivating a leaver frees one.
 *
 * Race safety: two admins (or two tabs) creating users at the same moment would both count N-1
 * active users and both insert. Every caller therefore takes a per-company transaction-scoped
 * advisory lock FIRST and counts inside the same transaction, so the second caller waits until the
 * first commits and then counts the new user (READ COMMITTED: each statement sees what committed
 * before it started).
 *
 * Why an advisory lock and not `SELECT … FOR UPDATE` on `company_subscriptions`: the tenant role has
 * SELECT only on that table (migration 0035), and Postgres requires UPDATE rights to lock a row.
 * The lock name is the same one-key scheme the stock and bill locks use
 * (`pg_advisory_xact_lock(hashtextextended(name, 0))`). It is released at commit / rollback.
 *
 * Callers must call it inside the tenant transaction that will insert / activate the user, after
 * any other locks they take (users.service: Admin role row lock, then this), always in that order.
 */
import { seatLimitMessage } from '@erp/shared';
import { sql } from 'drizzle-orm';
import { AppError } from '../http/app-error.js';
import type { TenantTx } from '../tenant/with-tenant.js';
import { countActiveUsers, loadSubscriptionState } from './company-subscription.js';

function seatLockName(companyId: string): string {
  return `company-seats:${companyId}`;
}

/**
 * Refuses with 409 `seat_limit_reached` (details `{ seats, seatsUsed }`) when the company already
 * has as many active users as it has seats. Holds the company's seat lock until the transaction
 * ends, so the caller's insert / activation is counted by the next caller.
 */
export async function assertSeatAvailable(t: TenantTx, now: Date): Promise<void> {
  await t.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${seatLockName(t.companyId)}, 0))`,
  );
  const state = await loadSubscriptionState(t.tx, t.companyId, now);
  const seatsUsed = await countActiveUsers(t.tx, t.companyId);
  const { seats } = state.facts;
  if (seatsUsed >= seats) {
    throw new AppError('seat_limit_reached', seatLimitMessage(seats, state.status), {
      seats,
      seatsUsed,
    });
  }
}

/**
 * The master admin dashboard answer (contract: `@erp/shared` platform/platform-dashboard.ts).
 *
 * - organizations by status: every status listed, 0 when none;
 * - users online: organization users active in the last minutes (sessions/sessions.repo.ts);
 * - at risk: organizations nobody used lately (platform-common/organization-health-sql.ts);
 * - paying seats: seats of organizations in `active` or `grace` (a paid period, or its grace);
 * - money this month: POSTED payments received in the current India calendar month;
 * - due in 7 days / trials ending / free periods ending in 7 days: the due list's own windows
 *   (due/due-window.ts).
 */
import {
  daysInMonth,
  isoDateParts,
  SUBSCRIPTION_STATUSES,
  type PlatformDashboard,
  type SubscriptionStatus,
} from '@erp/shared';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { countAtRisk } from '../platform-common/organization-health-sql.js';
import { statusDayOf } from '../platform-common/subscription-status-sql.js';
import { countOnline } from '../sessions/sessions.repo.js';
import { countByStatus, countDue, receivedBetween } from './dashboard.repo.js';

const PAYING: ReadonlySet<SubscriptionStatus> = new Set(['active', 'grace']);

/** First and last day of the month of `today`, and its `YYYY-MM`. */
function monthOf(today: string): { month: string; from: string; to: string } {
  const { year, month } = isoDateParts(today);
  const yyyyMm = today.slice(0, 7);
  return {
    month: yyyyMm,
    from: `${yyyyMm}-01`,
    to: `${yyyyMm}-${String(daysInMonth(year, month)).padStart(2, '0')}`,
  };
}

export async function getDashboard(ctx: PlatformServiceContext): Promise<PlatformDashboard> {
  const day = statusDayOf(ctx.today);
  const month = monthOf(ctx.today);
  const statusRows = await countByStatus(ctx.db, day);
  const money = await receivedBetween(ctx.db, month.from, month.to);
  const due = await countDue(ctx.db, day);
  const usersOnline = await countOnline(ctx.db, ctx.now);
  const atRisk = await countAtRisk(ctx.db, day, ctx.now);

  const byStatus = Object.fromEntries(
    Object.keys(SUBSCRIPTION_STATUSES).map((status) => [status, 0]),
  ) as Record<SubscriptionStatus, number>;
  let total = 0;
  let payingSeats = 0;
  for (const row of statusRows) {
    byStatus[row.status] = row.organizations;
    total += row.organizations;
    if (PAYING.has(row.status)) payingSeats += row.seats;
  }

  return {
    today: ctx.today,
    organizations: { total, byStatus },
    usersOnline,
    atRisk,
    payingSeats,
    moneyThisMonth: { month: month.month, amount: money.amount, payments: money.payments },
    dueInSevenDays: due.payments,
    trialsEndingInSevenDays: due.trials,
    freeEndingInSevenDays: due.free,
  };
}

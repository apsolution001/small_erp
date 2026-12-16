/**
 * Which organizations need a follow-up (owner 2026-12-15: 7 days grace, then read-only; trial
 * 14 days; owner 2026-12-16: a free period is its own status and its own follow-up reason): the ONE
 * definition shared by the due list and the dashboard's counts.
 *
 *   trial  whose last trial day is in the window (today .. today + 6)
 *   free   whose last free day is in the window (same window as a trial)
 *   active whose paid period ends in the window
 *   grace  every one (the period has ended; the money is overdue)
 *
 * Suspended and expired organizations are not followed up here (suspended is a manual hold;
 * expired is past grace and shows on the organizations list with its status filter).
 */
import { addDaysIso, DUE_WINDOW_DAYS, type dueStatusSchema } from '@erp/shared';
import { and, lte, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { companySubscriptions } from '../../../db/schema/index.js';
import {
  statusCase,
  statusIs,
  type StatusDay,
} from '../platform-common/subscription-status-sql.js';

export type DueStatus = z.infer<typeof dueStatusSchema>;

/** Last day inside the window. */
export function windowEnd(day: StatusDay): string {
  return addDaysIso(day.today, DUE_WINDOW_DAYS - 1);
}

/** Organizations of `status` that are due in the window (every reason when `status` is undefined). */
export function dueCondition(day: StatusDay, status?: DueStatus): SQL {
  const end = windowEnd(day);
  const cs = companySubscriptions;
  const parts: Record<DueStatus, SQL | undefined> = {
    trial: and(statusIs('trial', day), lte(cs.trialEndsOn, end)),
    free: and(statusIs('free', day), lte(cs.trialEndsOn, end)),
    active: and(statusIs('active', day), lte(cs.paidUntil, end)),
    grace: statusIs('grace', day),
  };
  const chosen = status === undefined ? Object.values(parts) : [parts[status]];
  return or(...chosen) ?? sql`false`;
}

/**
 * The date a due organization is due: the last unpaid day for a trial or free period, else the
 * last paid day.
 */
export function dueOnSql(day: StatusDay): SQL<string> {
  const cs = companySubscriptions;
  return sql<string>`(case when ${statusCase(day)} in ('trial', 'free') then ${cs.trialEndsOn} else ${cs.paidUntil} end)`;
}

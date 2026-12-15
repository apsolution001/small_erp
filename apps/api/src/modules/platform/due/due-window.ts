/**
 * Which organizations need a follow-up (owner 2026-12-15: 7 days grace, then read-only; trial
 * 14 days): the ONE definition shared by the due list and the dashboard's counts.
 *
 *   trial  whose last trial day is in the window (today .. today + 6)
 *   active whose paid period ends in the window
 *   grace  every one (the period has ended; the money is overdue)
 *
 * Suspended and expired organizations are not followed up here (suspended is a manual hold;
 * expired is past grace and shows on the organizations list with its status filter).
 */
import { addDaysIso, DUE_WINDOW_DAYS } from '@erp/shared';
import { and, lte, or, sql, type SQL } from 'drizzle-orm';
import { companySubscriptions } from '../../../db/schema/index.js';
import {
  statusCase,
  statusIs,
  type StatusDay,
} from '../platform-common/subscription-status-sql.js';

export type DueStatus = 'trial' | 'active' | 'grace';

/** Last day inside the window. */
export function windowEnd(day: StatusDay): string {
  return addDaysIso(day.today, DUE_WINDOW_DAYS - 1);
}

/** Organizations of `status` that are due in the window (all three when `status` is undefined). */
export function dueCondition(day: StatusDay, status?: DueStatus): SQL {
  const end = windowEnd(day);
  const cs = companySubscriptions;
  const parts: Record<DueStatus, SQL | undefined> = {
    trial: and(statusIs('trial', day), lte(cs.trialEndsOn, end)),
    active: and(statusIs('active', day), lte(cs.paidUntil, end)),
    grace: statusIs('grace', day),
  };
  const chosen = status === undefined ? Object.values(parts) : [parts[status]];
  return or(...chosen) ?? sql`false`;
}

/** The date a due organization is due: last trial day for a trial, else the last paid day. */
export function dueOnSql(day: StatusDay): SQL<string> {
  const cs = companySubscriptions;
  return sql<string>`(case when ${statusCase(day)} = 'trial' then ${cs.trialEndsOn} else ${cs.paidUntil} end)`;
}

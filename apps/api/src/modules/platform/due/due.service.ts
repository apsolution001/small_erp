/**
 * The due list answer: rows from due.repo.ts with the shared status (`subscriptionStateOf`, the
 * same rule every other screen uses), price, grace end and last login (one read-only tenant
 * transaction for the page).
 */
import {
  graceEndsOn,
  isUnpaidPeriod,
  monthlyPrice,
  type platformDueListQuerySchema,
  type PlatformDueListResponse,
  type PlatformDueRow,
} from '@erp/shared';
import type { z } from 'zod';
import { subscriptionStateOf } from '../../../core/billing/company-subscription.js';
import { isoOrNull, latestLogins } from '../platform-common/last-login.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { statusDayOf } from '../platform-common/subscription-status-sql.js';
import { listDue, type DueDbRow } from './due.repo.js';

type DueQuery = z.output<typeof platformDueListQuerySchema>;

function toDueRow(now: Date, row: DueDbRow, lastLogin: Date | null | undefined): PlatformDueRow {
  const { facts } = row;
  const { status } = subscriptionStateOf(facts, now);
  // A trial or free period is due on its last unpaid day; a paid period (active or grace) on its
  // last paid day.
  const paidUntil = isUnpaidPeriod(status) ? null : facts.paidUntil;
  return {
    id: row.id,
    name: row.name,
    status,
    seats: facts.seats,
    monthlyPrice: monthlyPrice(facts.seats),
    dueOn: paidUntil ?? facts.trialEndsOn,
    graceEndsOn: paidUntil === null ? null : graceEndsOn(paidUntil),
    phone: row.phone,
    email: row.email,
    lastLoginAt: isoOrNull(lastLogin),
  };
}

export async function listDuePage(
  ctx: PlatformServiceContext,
  query: DueQuery,
): Promise<PlatformDueListResponse> {
  const { rows, total } = await listDue(ctx.db, query, statusDayOf(ctx.today));
  const logins = await latestLogins(
    ctx.db,
    rows.map((row) => row.id),
  );
  return {
    items: rows.map((row) => toDueRow(ctx.now, row, logins.get(row.id))),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

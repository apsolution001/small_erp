/**
 * Follow-up queries. Every function takes a `TenantTx` (a transaction bound to the session's
 * company) and ALSO filters by `t.companyId`; RLS is the second net.
 *
 * The lead, the customer and the assignee (`user`, a global auth table without RLS) are joined
 * with plain LEFT JOINs limited to the same company (no correlated subqueries), so a row can never
 * show another company's names.
 *
 * Due-date filters are days in India time (`Asia/Kolkata`, the owner's market): `dueFrom` keeps
 * follow-ups due at or after 00:00 of that day, `dueTo` those due before 00:00 of the next day.
 * Both bounds are constants, so the `(company_id, due_at)` index serves them.
 */
import type { followUpStatusSchema, followUpTypeSchema } from '@erp/shared';
import { and, eq, gte, lt, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { customers, followUps, leads, user } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { z } from 'zod';

/** The time zone whose calendar days the `dueFrom` / `dueTo` filters use. */
export const FOLLOW_UP_DAY_TIME_ZONE = 'Asia/Kolkata';

export type FollowUpType = z.infer<typeof followUpTypeSchema>;
export type FollowUpStatus = z.infer<typeof followUpStatusSchema>;

/** The columns a follow-up save writes. */
export interface FollowUpValues {
  type: FollowUpType;
  leadId: string | null;
  customerId: string | null;
  dueAt: Date;
  assignedTo: string;
  notes: string | null;
  status: FollowUpStatus;
  outcome: string | null;
  completedAt: Date | null;
}

export interface FollowUpRow extends FollowUpValues {
  id: string;
  leadPersonName: string | null;
  customerCode: string | null;
  customerName: string | null;
  assignedToName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type FollowUpSort = 'dueAt' | 'type' | 'status';

/** Parsed `followUpListQuerySchema` (paging, search, sort and the follow-up filters). */
export interface FollowUpListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: FollowUpSort | undefined;
  dir: 'asc' | 'desc';
  status?: FollowUpStatus | undefined;
  type?: FollowUpType | undefined;
  assignedToId?: string | undefined;
  leadId?: string | undefined;
  customerId?: string | undefined;
  /** `YYYY-MM-DD` (validated by the contract). */
  dueFrom?: string | undefined;
  dueTo?: string | undefined;
}

export type FollowUpExportQuery = Omit<FollowUpListQuery, 'page' | 'pageSize'>;

const columns = {
  id: followUps.id,
  // The `follow_ups_type_ck` / `follow_ups_status_ck` checks keep these inside the fixed lists.
  type: sql<FollowUpType>`${followUps.type}`,
  leadId: followUps.leadId,
  leadPersonName: leads.personName,
  customerId: followUps.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  dueAt: followUps.dueAt,
  assignedTo: followUps.assignedTo,
  assignedToName: user.name,
  notes: followUps.notes,
  status: sql<FollowUpStatus>`${followUps.status}`,
  outcome: followUps.outcome,
  completedAt: followUps.completedAt,
  createdAt: followUps.createdAt,
  updatedAt: followUps.updatedAt,
};

const spec = listSpec<FollowUpSort>({
  search: [followUps.notes, followUps.outcome],
  sort: { dueAt: followUps.dueAt, type: followUps.type, status: followUps.status },
  defaultSort: 'dueAt',
  id: followUps.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(followUps.companyId, t.companyId);

/** 00:00 of `day` (`YYYY-MM-DD`) in India time, plus `addDays` days, as a timestamptz. */
function dayStart(day: string, addDays = 0): SQL {
  return sql`((${day}::date + ${addDays}::int)::timestamp at time zone ${FOLLOW_UP_DAY_TIME_ZONE})`;
}

/** `follow_ups LEFT JOIN leads, customers, user`, all of the same company. */
function selectFollowUps(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(followUps)
    .leftJoin(leads, and(eq(leads.id, followUps.leadId), eq(leads.companyId, t.companyId)))
    .leftJoin(
      customers,
      and(eq(customers.id, followUps.customerId), eq(customers.companyId, t.companyId)),
    )
    .leftJoin(user, and(eq(user.id, followUps.assignedTo), eq(user.companyId, t.companyId)));
}

function filterWhere(t: TenantTx, query: FollowUpExportQuery): SQL | undefined {
  const equal = (column: AnyColumn, value: string | undefined) =>
    value === undefined ? undefined : eq(column, value);
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    equal(followUps.status, query.status),
    equal(followUps.type, query.type),
    equal(followUps.assignedTo, query.assignedToId),
    equal(followUps.leadId, query.leadId),
    equal(followUps.customerId, query.customerId),
    query.dueFrom === undefined ? undefined : gte(followUps.dueAt, dayStart(query.dueFrom)),
    query.dueTo === undefined ? undefined : lt(followUps.dueAt, dayStart(query.dueTo, 1)),
  );
}

export function listFollowUps(
  t: TenantTx,
  query: FollowUpListQuery,
): Promise<ListPage<FollowUpRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectFollowUps(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(followUps, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allFollowUps(t: TenantTx, query: FollowUpExportQuery): Promise<FollowUpRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectFollowUps(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/**
 * One follow-up of the company, or null. `forUpdate` locks the follow-up row only
 * (`FOR UPDATE OF follow_ups`), never the joined lead, customer or user.
 */
export async function findFollowUp(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<FollowUpRow | null> {
  const query = selectFollowUps(t).where(and(inCompany(t), eq(followUps.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: followUps }) : await query;
  return row ?? null;
}

/** Inserts and returns the new id (callers re-read with `findFollowUp` for the joined names). */
export async function insertFollowUp(
  t: TenantTx,
  values: FollowUpValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(followUps)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: followUps.id });
  if (!row) throw new Error('Follow-up insert returned no row');
  return row.id;
}

export async function updateFollowUp(
  t: TenantTx,
  id: string,
  values: FollowUpValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(followUps)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(followUps.id, id)))
    .returning({ id: followUps.id });
  if (updated.length === 0) throw new Error(`Follow-up ${id} vanished inside its own transaction`);
}

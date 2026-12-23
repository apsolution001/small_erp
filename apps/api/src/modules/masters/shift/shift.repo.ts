/**
 * Shift queries (copy of the Payment term repo). Every function takes a `TenantTx`
 * (core/tenant/with-tenant.ts) and ALSO filters by `t.companyId`; RLS is the second safety net.
 *
 * Shifts have no code: the name is the key (unique per company, any case), so search, the
 * default sort and the dropdown all work on the name, and the dropdown option's `code` is null.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { shifts } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  searchCondition,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import { optionsPage } from '../../../core/list/options.js';
import type { ReferenceRow } from '../../../core/masters/active-reference.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "name already used in this company" (any case). */
export const SHIFT_NAME_UNIQUE = 'shifts_company_name_uq';

const columns = {
  id: shifts.id,
  name: shifts.name,
  startTime: shifts.startTime,
  endTime: shifts.endTime,
  isActive: shifts.isActive,
  createdAt: shifts.createdAt,
  updatedAt: shifts.updatedAt,
};

export interface ShiftRow {
  id: string;
  name: string;
  /** `HH:MM`, or null. */
  startTime: string | null;
  endTime: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShiftValues {
  name: string;
  startTime: string | null;
  endTime: string | null;
}

export type ShiftSort = 'name' | 'startTime';

const lowerName = sql`lower(${shifts.name})`;

const spec = listSpec<ShiftSort>({
  search: [shifts.name],
  sort: { name: lowerName, startTime: shifts.startTime },
  defaultSort: 'name',
  id: shifts.id,
  isActive: shifts.isActive,
});

const inCompany = (t: TenantTx) => eq(shifts.companyId, t.companyId);

export function listShifts(t: TenantTx, query: ListQuery<ShiftSort>): Promise<ListPage<ShiftRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      t.tx
        .select(columns)
        .from(shifts)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(shifts, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allShifts(
  t: TenantTx,
  query: Pick<ListQuery<ShiftSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<ShiftRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    t.tx
      .select(columns)
      .from(shifts)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** Dropdown option: no code column, so `code` is always null. */
const optionColumns = {
  id: shifts.id,
  code: sql<string | null>`null::text`,
  name: shifts.name,
  isActive: shifts.isActive,
};

export function shiftOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(shifts)
        .where(and(inCompany(t), eq(shifts.isActive, true), searchCondition(spec.search, query.q)))
        .orderBy(asc(lowerName), asc(shifts.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(shifts)
        .where(and(inCompany(t), eq(shifts.id, id)));
      return row ?? null;
    },
  });
}

/** One shift of the company, or null. `forUpdate` locks the row until the transaction ends. */
export async function findShift(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ShiftRow | null> {
  const query = t.tx
    .select(columns)
    .from(shifts)
    .where(and(inCompany(t), eq(shifts.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/**
 * For documents that reference a shift (Daily Production Entry): status + name, for the
 * active-reference rule (`assertActiveReferences`).
 */
export async function findShiftReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: shifts.isActive, display: shifts.name })
    .from(shifts)
    .where(and(inCompany(t), eq(shifts.id, id)));
  return row ?? null;
}

export async function insertShift(
  t: TenantTx,
  values: ShiftValues,
  userId: string,
): Promise<ShiftRow> {
  const [row] = await t.tx
    .insert(shifts)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning(columns);
  if (!row) throw new Error('Shift insert returned no row');
  return row;
}

export async function updateShift(
  t: TenantTx,
  id: string,
  values: Partial<ShiftValues> & { isActive?: boolean },
  userId: string,
): Promise<ShiftRow> {
  const [row] = await t.tx
    .update(shifts)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(shifts.id, id)))
    .returning(columns);
  if (!row) throw new Error(`Shift ${id} vanished inside its own transaction`);
  return row;
}

/**
 * UOM queries. Every function takes a `TenantTx` (core/tenant/with-tenant.ts), so it can only run
 * inside a transaction bound to the session's company; each query ALSO filters by
 * `t.companyId` (RLS is the second safety net, not the only one).
 *
 * The reference for every master repo: one column map, one list spec, list / all / options /
 * find / insert / update / set-active, and the unique-key name the service maps to a field error.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { uoms } from '../../../db/schema/index.js';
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

/** The unique index behind "code already used in this company" (any case). */
export const UOM_CODE_UNIQUE = 'uoms_company_code_uq';

const columns = {
  id: uoms.id,
  code: uoms.code,
  name: uoms.name,
  decimals: uoms.decimals,
  isActive: uoms.isActive,
  createdAt: uoms.createdAt,
  updatedAt: uoms.updatedAt,
};

export interface UomRow {
  id: string;
  code: string;
  name: string;
  decimals: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UomValues {
  code: string;
  name: string;
  decimals: number;
}

export type UomSort = 'code' | 'name';

const spec = listSpec<UomSort>({
  search: [uoms.code, uoms.name],
  sort: { code: uoms.code, name: sql`lower(${uoms.name})` },
  defaultSort: 'code',
  id: uoms.id,
  isActive: uoms.isActive,
});

const inCompany = (t: TenantTx) => eq(uoms.companyId, t.companyId);

export function listUoms(t: TenantTx, query: ListQuery<UomSort>): Promise<ListPage<UomRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      t.tx
        .select(columns)
        .from(uoms)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(uoms, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allUoms(
  t: TenantTx,
  query: Pick<ListQuery<UomSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<UomRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    t.tx
      .select(columns)
      .from(uoms)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = { id: uoms.id, code: uoms.code, name: uoms.name, isActive: uoms.isActive };

export function uomOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(uoms)
        .where(and(inCompany(t), eq(uoms.isActive, true), searchCondition(spec.search, query.q)))
        .orderBy(asc(uoms.code), asc(uoms.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(uoms)
        .where(and(inCompany(t), eq(uoms.id, id)));
      return row ?? null;
    },
  });
}

/** One UOM of the company, or null. `forUpdate` locks the row until the transaction ends. */
export async function findUom(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<UomRow | null> {
  const query = t.tx
    .select(columns)
    .from(uoms)
    .where(and(inCompany(t), eq(uoms.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/** For other masters that reference a UOM (Item): status + code, for the active-reference rule. */
export async function findUomReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: uoms.isActive, display: uoms.code })
    .from(uoms)
    .where(and(inCompany(t), eq(uoms.id, id)));
  return row ?? null;
}

export async function insertUom(t: TenantTx, values: UomValues, userId: string): Promise<UomRow> {
  const [row] = await t.tx
    .insert(uoms)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning(columns);
  if (!row) throw new Error('UOM insert returned no row');
  return row;
}

export async function updateUom(
  t: TenantTx,
  id: string,
  values: Partial<UomValues> & { isActive?: boolean },
  userId: string,
): Promise<UomRow> {
  const [row] = await t.tx
    .update(uoms)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(uoms.id, id)))
    .returning(columns);
  if (!row) throw new Error(`UOM ${id} vanished inside its own transaction`);
  return row;
}

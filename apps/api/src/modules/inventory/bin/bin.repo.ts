/**
 * Bin queries (master pattern of `masters/warehouse`). Every function takes a `TenantTx` and ALSO
 * filters by `t.companyId`; RLS is the second safety net. The warehouse is joined on id AND
 * company. Codes are unique per warehouse in any case (`bins_company_warehouse_code_uq`).
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, ne, sql, type SQL } from 'drizzle-orm';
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
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { bins, stockBalances, warehouses } from '../../../db/schema/index.js';

/** The unique index behind "code already used in this warehouse" (any case). */
export const BIN_CODE_UNIQUE = 'bins_company_warehouse_code_uq';

const columns = {
  id: bins.id,
  warehouseId: bins.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  code: bins.code,
  name: bins.name,
  isActive: bins.isActive,
  createdAt: bins.createdAt,
  updatedAt: bins.updatedAt,
};

export interface BinRow {
  id: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BinValues {
  warehouseId: string;
  code: string;
  name: string;
}

export type BinSort = 'code' | 'name' | 'warehouse';

export type BinListQuery = ListQuery<BinSort> & { warehouseId?: string | undefined };
export type BinExportQuery = Pick<BinListQuery, 'q' | 'status' | 'sort' | 'dir' | 'warehouseId'>;

const spec = listSpec<BinSort>({
  search: [bins.code, bins.name],
  sort: {
    code: bins.code,
    name: sql`lower(${bins.name})`,
    warehouse: sql`${warehouses.code} || ' ' || ${bins.code}`,
  },
  defaultSort: 'code',
  id: bins.id,
  isActive: bins.isActive,
});

const inCompany = (t: TenantTx) => eq(bins.companyId, t.companyId);

function selectBins(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(bins)
    .innerJoin(
      warehouses,
      and(eq(warehouses.id, bins.warehouseId), eq(warehouses.companyId, bins.companyId)),
    );
}

function filterWhere(t: TenantTx, query: BinExportQuery): SQL | undefined {
  return listWhere(
    spec,
    query,
    inCompany(t),
    query.warehouseId === undefined ? undefined : eq(bins.warehouseId, query.warehouseId),
  );
}

export function listBins(t: TenantTx, query: BinListQuery): Promise<ListPage<BinRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectBins(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(bins, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allBins(t: TenantTx, query: BinExportQuery): Promise<BinRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectBins(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = { id: bins.id, code: bins.code, name: bins.name, isActive: bins.isActive };

/** Active bins of ONE warehouse (`include` adds a saved one of that warehouse, any status). */
export function binOptions(
  t: TenantTx,
  query: { warehouseId: string; q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  const ofWarehouse = and(inCompany(t), eq(bins.warehouseId, query.warehouseId));
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(bins)
        .where(and(ofWarehouse, eq(bins.isActive, true), searchCondition(spec.search, query.q)))
        .orderBy(asc(bins.code), asc(bins.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(bins)
        .where(and(ofWarehouse, eq(bins.id, id)));
      return row ?? null;
    },
  });
}

/** One bin of the company, or null. `forUpdate` locks the bin row until the transaction ends. */
export async function findBin(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<BinRow | null> {
  const query = selectBins(t).where(and(inCompany(t), eq(bins.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update', { of: bins }) : await query;
  return row ?? null;
}

/** True when the bin holds stock of any item (read under the bin's `FOR UPDATE` lock). */
export async function binHasStock(t: TenantTx, id: string): Promise<boolean> {
  const [row] = await t.tx
    .select({ id: stockBalances.binId })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        eq(stockBalances.binId, id),
        ne(stockBalances.qty, '0'),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export async function insertBin(t: TenantTx, values: BinValues, userId: string): Promise<string> {
  const [row] = await t.tx
    .insert(bins)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: bins.id });
  if (!row) throw new Error('Bin insert returned no row');
  return row.id;
}

export async function updateBin(
  t: TenantTx,
  id: string,
  values: Partial<Omit<BinValues, 'warehouseId'>> & { isActive?: boolean },
  userId: string,
): Promise<void> {
  await t.tx
    .update(bins)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(bins.id, id)));
}

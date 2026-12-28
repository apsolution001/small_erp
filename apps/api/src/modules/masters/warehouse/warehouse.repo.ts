/**
 * Warehouse queries (copy of the UOM reference repo). Every function takes a `TenantTx`
 * (core/tenant/with-tenant.ts) and ALSO filters by `t.companyId`; RLS is the second safety net.
 *
 * Code: auto-suggested `WH-0001` (`nextWarehouseCode`), editable, unique per company in any case.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { stockBalances, stockLedger, warehouses } from '../../../db/schema/index.js';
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
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "code already used in this company" (any case). */
export const WAREHOUSE_CODE_UNIQUE = 'warehouses_company_code_uq';

const columns = {
  id: warehouses.id,
  code: warehouses.code,
  name: warehouses.name,
  address: warehouses.address,
  usesBins: warehouses.usesBins,
  isActive: warehouses.isActive,
  createdAt: warehouses.createdAt,
  updatedAt: warehouses.updatedAt,
};

export interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  address: string | null;
  usesBins: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface WarehouseValues {
  code: string;
  name: string;
  address: string | null;
  usesBins: boolean;
}

export type WarehouseSort = 'code' | 'name';

const spec = listSpec<WarehouseSort>({
  search: [warehouses.code, warehouses.name],
  sort: { code: warehouses.code, name: sql`lower(${warehouses.name})` },
  defaultSort: 'code',
  id: warehouses.id,
  isActive: warehouses.isActive,
});

const inCompany = (t: TenantTx) => eq(warehouses.companyId, t.companyId);

export function listWarehouses(
  t: TenantTx,
  query: ListQuery<WarehouseSort>,
): Promise<ListPage<WarehouseRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      t.tx
        .select(columns)
        .from(warehouses)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(warehouses, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allWarehouses(
  t: TenantTx,
  query: Pick<ListQuery<WarehouseSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<WarehouseRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    t.tx
      .select(columns)
      .from(warehouses)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = {
  id: warehouses.id,
  code: warehouses.code,
  name: warehouses.name,
  isActive: warehouses.isActive,
};

/**
 * Dropdown. Owner rule for later screens: a company with only one active warehouse gets it picked
 * automatically — the screen does that when this answer holds exactly one item.
 */
export function warehouseOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(warehouses)
        .where(
          and(inCompany(t), eq(warehouses.isActive, true), searchCondition(spec.search, query.q)),
        )
        .orderBy(asc(warehouses.code), asc(warehouses.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(warehouses)
        .where(and(inCompany(t), eq(warehouses.id, id)));
      return row ?? null;
    },
  });
}

/** One warehouse of the company, or null. `forUpdate` locks the row until the transaction ends. */
export async function findWarehouse(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<WarehouseRow | null> {
  const query = t.tx
    .select(columns)
    .from(warehouses)
    .where(and(inCompany(t), eq(warehouses.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/** For documents that pick a warehouse (stock): status + code, for the active-reference rule. */
export async function findWarehouseReference(
  t: TenantTx,
  id: string,
): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: warehouses.isActive, display: warehouses.code })
    .from(warehouses)
    .where(and(inCompany(t), eq(warehouses.id, id)));
  return row ?? null;
}

/**
 * True once any stock ever moved in the warehouse (for the "Uses bins" switch). Every balance comes
 * from ledger rows, which are never deleted, so this covers stock on hand too. Read under the
 * warehouse's `FOR UPDATE` lock: postings share-lock the warehouse, so no stock can arrive between
 * this check and the switch.
 */
export async function warehouseHasStockHistory(t: TenantTx, id: string): Promise<boolean> {
  const [row] = await t.tx
    .select({ id: stockLedger.id })
    .from(stockLedger)
    .where(and(eq(stockLedger.companyId, t.companyId), eq(stockLedger.warehouseId, id)))
    .limit(1);
  return row !== undefined;
}

/** True when the warehouse holds stock of any item (read under its `FOR UPDATE` lock). */
export async function warehouseHasStock(t: TenantTx, id: string): Promise<boolean> {
  const [row] = await t.tx
    .select({ id: stockBalances.warehouseId })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        eq(stockBalances.warehouseId, id),
        gt(stockBalances.qty, '0'),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Suggested next code: `WH-0001`, `WH-0002` … (editable; the unique index is the real guard). */
export function nextWarehouseCode(t: TenantTx): Promise<string> {
  return nextCode(
    t,
    { table: warehouses, code: warehouses.code, companyId: warehouses.companyId },
    CODE_PREFIXES.warehouse,
  );
}

export async function insertWarehouse(
  t: TenantTx,
  values: WarehouseValues,
  userId: string,
): Promise<WarehouseRow> {
  const [row] = await t.tx
    .insert(warehouses)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning(columns);
  if (!row) throw new Error('Warehouse insert returned no row');
  return row;
}

export async function updateWarehouse(
  t: TenantTx,
  id: string,
  values: Partial<WarehouseValues> & { isActive?: boolean },
  userId: string,
): Promise<WarehouseRow> {
  const [row] = await t.tx
    .update(warehouses)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(warehouses.id, id)))
    .returning(columns);
  if (!row) throw new Error(`Warehouse ${id} vanished inside its own transaction`);
  return row;
}

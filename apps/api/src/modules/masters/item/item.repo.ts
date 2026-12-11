/**
 * Item queries. Every function takes a `TenantTx` (core/tenant/with-tenant.ts), so it can only run
 * inside a transaction bound to the session's company; each query ALSO filters by `t.companyId`
 * (RLS is the second safety net, not the only one).
 *
 * Every read joins the item's unit (`uoms`) so the record carries `{ id, code, name, decimals }`.
 * The join condition also pins the unit to the same company: a foreign key skips RLS, so the
 * company filter on the joined table is stated explicitly rather than assumed.
 */
import type { ItemType, OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { items, uoms } from '../../../db/schema/index.js';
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
import type { CodeColumns } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "code already used in this company" (any case). */
export const ITEM_CODE_UNIQUE = 'items_company_code_uq';

/** Columns `nextCode` scans for the highest `ITEM-NNNN`. */
export const ITEM_CODE_COLUMNS: CodeColumns = {
  table: items,
  code: items.code,
  companyId: items.companyId,
};

const columns = {
  id: items.id,
  code: items.code,
  name: items.name,
  itemType: items.itemType,
  uom: { id: uoms.id, code: uoms.code, name: uoms.name, decimals: uoms.decimals },
  hsnCode: items.hsnCode,
  gstRate: items.gstRate,
  salePrice: items.salePrice,
  purchasePrice: items.purchasePrice,
  reorderLevel: items.reorderLevel,
  description: items.description,
  isActive: items.isActive,
  createdAt: items.createdAt,
  updatedAt: items.updatedAt,
};

/** One item as stored: decimals are the database's `numeric` text (scale 2 / 3). */
export interface ItemRow {
  id: string;
  code: string;
  name: string;
  /** Guarded by the `items_item_type_ck` check constraint. */
  itemType: string;
  uom: { id: string; code: string; name: string; decimals: number };
  hsnCode: string | null;
  gstRate: string;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** What a save writes (the parsed `itemInputSchema`, decimals already normalised). */
export interface ItemValues {
  code: string;
  name: string;
  itemType: ItemType;
  uomId: string;
  hsnCode: string | null;
  gstRate: number;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  description: string | null;
}

export type ItemSort = 'code' | 'name' | 'itemType';

export type ItemListQuery = ListQuery<ItemSort> & { itemType?: ItemType | undefined };
export type ItemExportQuery = Pick<ItemListQuery, 'q' | 'status' | 'sort' | 'dir' | 'itemType'>;

const spec = listSpec<ItemSort>({
  search: [items.code, items.name],
  sort: { code: items.code, name: sql`lower(${items.name})`, itemType: items.itemType },
  defaultSort: 'code',
  id: items.id,
  isActive: items.isActive,
});

const inCompany = (t: TenantTx) => eq(items.companyId, t.companyId);

/** The item's unit, in the same company (explicit, because foreign keys skip RLS). */
const unitJoin = (t: TenantTx) => and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId));

function itemWhere(t: TenantTx, query: ItemExportQuery): SQL | undefined {
  const byType = query.itemType === undefined ? undefined : eq(items.itemType, query.itemType);
  return listWhere(spec, query, inCompany(t), byType);
}

function selectRows(t: TenantTx, where: SQL | undefined, query: ItemExportQuery) {
  return (limit: number, offset: number): Promise<ItemRow[]> =>
    t.tx
      .select(columns)
      .from(items)
      .innerJoin(uoms, unitJoin(t))
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listItems(t: TenantTx, query: ItemListQuery): Promise<ListPage<ItemRow>> {
  const where = itemWhere(t, query);
  return listPage(query, {
    rows: selectRows(t, where, query),
    // The filters touch `items` only, so the count needs no join.
    count: () => t.tx.$count(items, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allItems(t: TenantTx, query: ItemExportQuery): Promise<ItemRow[]> {
  return allRows(selectRows(t, itemWhere(t, query), query));
}

const optionColumns = {
  id: items.id,
  code: items.code,
  name: items.name,
  isActive: items.isActive,
};

/** Parsed `itemOptionsQuerySchema`: search, the saved value, and an optional item type. */
export interface ItemOptionsQuery {
  q?: string | undefined;
  include?: string | undefined;
  itemType?: ItemType | undefined;
}

/**
 * Active items for a dropdown, optionally of one type only (FG / RM / SCRAP pickers). `include`
 * still returns the saved item whatever its type or status, so a form can show its name.
 */
export function itemOptions(t: TenantTx, query: ItemOptionsQuery): Promise<OptionsResponse> {
  const byType = query.itemType === undefined ? undefined : eq(items.itemType, query.itemType);
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(items)
        .where(
          and(
            inCompany(t),
            eq(items.isActive, true),
            byType,
            searchCondition(spec.search, query.q),
          ),
        )
        .orderBy(asc(items.code), asc(items.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(items)
        .where(and(inCompany(t), eq(items.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One item of the company with its unit, or null. `forUpdate` locks the item row (not its unit)
 * until the transaction ends.
 */
export async function findItem(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ItemRow | null> {
  const query = t.tx
    .select(columns)
    .from(items)
    .innerJoin(uoms, unitJoin(t))
    .where(and(inCompany(t), eq(items.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update', { of: items }) : await query;
  return row ?? null;
}

/** `ItemValues` as the table stores them (`gst_rate` is `numeric`, sent as text). */
function toColumns(values: ItemValues) {
  return { ...values, gstRate: String(values.gstRate) };
}

/** Inserts the item and returns its id (read it back with `findItem` for the unit). */
export async function insertItem(t: TenantTx, values: ItemValues, userId: string): Promise<string> {
  const [row] = await t.tx
    .insert(items)
    .values({ ...toColumns(values), companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: items.id });
  if (!row) throw new Error('Item insert returned no row');
  return row.id;
}

export async function updateItem(
  t: TenantTx,
  id: string,
  values: ItemValues | { isActive: boolean },
  userId: string,
): Promise<void> {
  const set = 'isActive' in values ? values : toColumns(values);
  const [row] = await t.tx
    .update(items)
    .set({ ...set, updatedBy: userId })
    .where(and(inCompany(t), eq(items.id, id)))
    .returning({ id: items.id });
  if (!row) throw new Error(`Item ${id} vanished inside its own transaction`);
}

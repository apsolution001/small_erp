/**
 * Item queries. Every function takes a `TenantTx` (core/tenant/with-tenant.ts), so it can only run
 * inside a transaction bound to the session's company; each query ALSO filters by `t.companyId`
 * (RLS is the second safety net, not the only one).
 *
 * Every read joins the item's unit (`uoms`) so the record carries `{ id, code, name, decimals }`,
 * its optional second unit likewise, and its optional default supplier and warehouse as
 * `{ id, code, name }` or null. Each join
 * condition also pins the record to the same company: a foreign key skips RLS, so the company
 * filter on the joined table is stated explicitly rather than assumed.
 *
 * The photo columns are written by `item-photo.repo.ts`; reads here only carry `photoUpdatedAt`.
 */
import type { ItemTaxType, ItemType, OptionsResponse } from '@erp/shared';
import { and, asc, eq, exists, gt, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { items, stockBalances, suppliers, uoms, warehouses } from '../../../db/schema/index.js';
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
/** The unique index behind "barcode already used in this company" (any case; none = no clash). */
export const ITEM_BARCODE_UNIQUE = 'items_company_barcode_uq';

/** What a user finds an item by, on every screen that searches items (each has a trigram index). */
export const ITEM_SEARCH_COLUMNS = [
  items.code,
  items.name,
  items.brand,
  items.partNumber,
  items.barcode,
];

/** Columns `nextCode` scans for the highest `ITEM-NNNN`. */
export const ITEM_CODE_COLUMNS: CodeColumns = {
  table: items,
  code: items.code,
  companyId: items.companyId,
};

/** The units table once more, for the item's second unit (`uoms` is its main unit). */
export const secondUoms = alias(uoms, 'second_uoms');

const columns = {
  id: items.id,
  code: items.code,
  name: items.name,
  itemType: items.itemType,
  isSales: items.isSales,
  isPurchase: items.isPurchase,
  uom: { id: uoms.id, code: uoms.code, name: uoms.name, decimals: uoms.decimals },
  hsnCode: items.hsnCode,
  gstRate: items.gstRate,
  salePrice: items.salePrice,
  purchasePrice: items.purchasePrice,
  reorderLevel: items.reorderLevel,
  maxStockLevel: items.maxStockLevel,
  description: items.description,
  taxType: items.taxType,
  defaultSupplier: { id: suppliers.id, code: suppliers.code, name: suppliers.name },
  minOrderQty: items.minOrderQty,
  leadTimeDays: items.leadTimeDays,
  defaultWarehouse: { id: warehouses.id, code: warehouses.code, name: warehouses.name },
  brand: items.brand,
  partNumber: items.partNumber,
  size: items.size,
  materialGrade: items.materialGrade,
  weightPerUnit: items.weightPerUnit,
  barcode: items.barcode,
  secondUom: {
    id: secondUoms.id,
    code: secondUoms.code,
    name: secondUoms.name,
    decimals: secondUoms.decimals,
  },
  secondUomFactor: items.secondUomFactor,
  photoUpdatedAt: items.photoUpdatedAt,
  isActive: items.isActive,
  createdAt: items.createdAt,
  updatedAt: items.updatedAt,
};

/** A linked master as the item shows it. */
interface CodeNameRef {
  id: string;
  code: string;
  name: string;
}

/** One item as stored: decimals are the database's `numeric` text (scale 2 / 3). */
export interface ItemRow {
  id: string;
  code: string;
  name: string;
  /** Guarded by the `items_item_type_ck` check constraint. */
  itemType: string;
  isSales: boolean;
  isPurchase: boolean;
  uom: { id: string; code: string; name: string; decimals: number };
  hsnCode: string | null;
  gstRate: string;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  maxStockLevel: string;
  description: string | null;
  /** Guarded by the `items_tax_type_ck` check constraint. */
  taxType: string;
  defaultSupplier: CodeNameRef | null;
  minOrderQty: string;
  leadTimeDays: number;
  defaultWarehouse: CodeNameRef | null;
  brand: string | null;
  partNumber: string | null;
  size: string | null;
  materialGrade: string | null;
  weightPerUnit: string;
  barcode: string | null;
  secondUom: { id: string; code: string; name: string; decimals: number } | null;
  /** Main units in one second unit; null exactly when there is none (`items_second_uom_ck`). */
  secondUomFactor: string | null;
  photoUpdatedAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** What a save writes (the parsed `itemInputSchema`, decimals already normalised). */
export interface ItemValues {
  code: string;
  name: string;
  itemType: ItemType;
  isSales: boolean;
  isPurchase: boolean;
  uomId: string;
  hsnCode: string | null;
  gstRate: number;
  salePrice: string;
  purchasePrice: string;
  reorderLevel: string;
  maxStockLevel: string;
  description: string | null;
  taxType: ItemTaxType;
  defaultSupplierId: string | null;
  minOrderQty: string;
  leadTimeDays: number;
  defaultWarehouseId: string | null;
  brand: string | null;
  partNumber: string | null;
  size: string | null;
  materialGrade: string | null;
  weightPerUnit: string;
  barcode: string | null;
  secondUomId: string | null;
  secondUomFactor: string | null;
}

export type ItemSort = 'code' | 'name' | 'itemType';

export type ItemListQuery = ListQuery<ItemSort> & { itemType?: ItemType | undefined };
export type ItemExportQuery = Pick<ItemListQuery, 'q' | 'status' | 'sort' | 'dir' | 'itemType'>;

const spec = listSpec<ItemSort>({
  search: ITEM_SEARCH_COLUMNS,
  sort: { code: items.code, name: sql`lower(${items.name})`, itemType: items.itemType },
  defaultSort: 'code',
  id: items.id,
  isActive: items.isActive,
});

const inCompany = (t: TenantTx) => eq(items.companyId, t.companyId);

/** The item's unit, in the same company (explicit, because foreign keys skip RLS). */
const unitJoin = (t: TenantTx) => and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId));

/** The item's optional second unit, in the same company. */
export const secondUnitJoin = (t: TenantTx) =>
  and(eq(secondUoms.id, items.secondUomId), eq(secondUoms.companyId, t.companyId));

const supplierJoin = (t: TenantTx) =>
  and(eq(suppliers.id, items.defaultSupplierId), eq(suppliers.companyId, t.companyId));

const warehouseJoin = (t: TenantTx) =>
  and(eq(warehouses.id, items.defaultWarehouseId), eq(warehouses.companyId, t.companyId));

/** `items` with its units, default supplier and default warehouse, all of the same company. */
function selectItems(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(items)
    .innerJoin(uoms, unitJoin(t))
    .leftJoin(secondUoms, secondUnitJoin(t))
    .leftJoin(suppliers, supplierJoin(t))
    .leftJoin(warehouses, warehouseJoin(t));
}

function itemWhere(t: TenantTx, query: ItemExportQuery): SQL | undefined {
  const byType = query.itemType === undefined ? undefined : eq(items.itemType, query.itemType);
  return listWhere(spec, query, inCompany(t), byType);
}

function selectRows(t: TenantTx, where: SQL | undefined, query: ItemExportQuery) {
  return (limit: number, offset: number): Promise<ItemRow[]> =>
    selectItems(t)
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

/**
 * Dropdown order: the item whose barcode is exactly the search text, then the one whose code is
 * (any case, like the unique indexes), then the rest by code. So a scan always offers the right
 * item first, even when more than one page of items contains the same text.
 */
function optionsOrder(q: string | undefined): SQL[] {
  const byCode = [asc(items.code), asc(items.id)];
  const text = (q ?? '').trim();
  if (text === '') return byCode;
  const exactFirst = sql`case when lower(${items.barcode}) = lower(${text}::text) then 0 when lower(${items.code}) = lower(${text}::text) then 1 else 2 end`;
  return [exactFirst, ...byCode];
}

/**
 * Parsed `itemOptionsQuerySchema`: search, the saved value, an optional item type, sales or purchase
 * items only, and items in stock only (`warehouseId` narrows `inStock` and is ignored without it).
 */
export interface ItemOptionsQuery {
  q?: string | undefined;
  include?: string | undefined;
  itemType?: ItemType | undefined;
  isSales?: 'true' | undefined;
  isPurchase?: 'true' | undefined;
  inStock?: 'true' | undefined;
  warehouseId?: string | undefined;
}

/**
 * The item has stock on hand: in the given warehouse (any of its bins), or in any ACTIVE warehouse
 * of the company (a new document cannot choose an inactive one). Balances are never negative (`stock_balances_not_negative_ck`), so one row above 0 means
 * the total is above 0.
 */
function hasStock(t: TenantTx, warehouseId: string | undefined): SQL {
  return exists(
    t.tx
      .select({ one: sql`1` })
      .from(stockBalances)
      .innerJoin(
        warehouses,
        and(
          eq(warehouses.id, stockBalances.warehouseId),
          eq(warehouses.companyId, stockBalances.companyId),
        ),
      )
      .where(
        and(
          eq(stockBalances.companyId, t.companyId),
          eq(stockBalances.itemId, items.id),
          gt(stockBalances.qty, '0'),
          warehouseId === undefined
            ? eq(warehouses.isActive, true)
            : eq(stockBalances.warehouseId, warehouseId),
        ),
      ),
  );
}

/**
 * Active items for a dropdown, optionally of one type only (FG / RM / SCRAP pickers), sales items
 * only (sales order), purchase items only (purchase order) or items in stock only (documents that
 * take stock out). `include` still returns the saved item whatever its type, status or stock, so a
 * form can show its name.
 */
export function itemOptions(t: TenantTx, query: ItemOptionsQuery): Promise<OptionsResponse> {
  const byType = query.itemType === undefined ? undefined : eq(items.itemType, query.itemType);
  const salesOnly = query.isSales === undefined ? undefined : eq(items.isSales, true);
  const purchaseOnly = query.isPurchase === undefined ? undefined : eq(items.isPurchase, true);
  const inStockOnly = query.inStock === undefined ? undefined : hasStock(t, query.warehouseId);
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
            salesOnly,
            purchaseOnly,
            inStockOnly,
            searchCondition(spec.search, query.q),
          ),
        )
        .orderBy(...optionsOrder(query.q))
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
 * One item of the company with its linked masters, or null. `forUpdate` locks the item row only
 * (not the masters), in a statement of its own BEFORE the joined read: after waiting for an edit that
 * changed a linked master, a locking join would re-check the old one and lose the link or the row.
 */
export async function findItem(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ItemRow | null> {
  const thisItem = and(inCompany(t), eq(items.id, id));
  if (options.forUpdate === true) {
    await t.tx.select({ id: items.id }).from(items).where(thisItem).for('update');
  }
  const [row] = await selectItems(t).where(thisItem);
  return row ?? null;
}

/** `ItemValues` as the table stores them (`gst_rate` is `numeric`, sent as text). */
function toColumns(values: ItemValues) {
  return { ...values, gstRate: String(values.gstRate) };
}

/** Inserts the item and returns its id (read it back with `findItem` for the joins). */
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

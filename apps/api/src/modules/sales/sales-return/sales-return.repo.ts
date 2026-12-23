/**
 * Sales return queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`
 * (RLS is the second net); joined rows are limited to the same company.
 */
import { and, asc, count, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import {
  bins,
  customers,
  deliveryChallans,
  items,
  salesReturnLines,
  salesReturns,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { type LineUnitRow, type LineUnitValues } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

export type SalesReturnStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
export type SalesReturnSort = 'number' | 'documentDate';

/** Parsed `salesReturnListQuerySchema`. */
export interface SalesReturnListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: SalesReturnSort | undefined;
  dir: 'asc' | 'desc';
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  status?: SalesReturnStatus | undefined;
  customerId?: string | undefined;
  deliveryChallanId?: string | undefined;
}

export type SalesReturnExportQuery = Omit<SalesReturnListQuery, 'page' | 'pageSize'>;

/** The header columns a draft save writes (customer and warehouse copied from the challan). */
export interface SalesReturnHeaderValues {
  deliveryChallanId: string;
  customerId: string;
  warehouseId: string;
  documentDate: string;
  reason: string | null;
  notes: string | null;
}

export interface SalesReturnLineValues extends LineUnitValues {
  deliveryChallanLineId: string;
  itemId: string;
  binId: string | null;
}

export interface SalesReturnRow extends SalesReturnHeaderValues {
  id: string;
  number: string | null;
  status: SalesReturnStatus;
  customerCode: string;
  customerName: string;
  customerStateCode: string;
  deliveryChallanNumber: string | null;
  warehouseCode: string;
  warehouseName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface SalesReturnLineRow extends SalesReturnLineValues, LineUnitRow {
  id: string;
  lineNo: number;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  binCode: string | null;
  binName: string | null;
}

const columns = {
  id: salesReturns.id,
  number: salesReturns.number,
  // `sales_returns_status_ck` keeps it inside the fixed list.
  status: sql<SalesReturnStatus>`${salesReturns.status}`,
  documentDate: salesReturns.documentDate,
  notes: salesReturns.notes,
  reason: salesReturns.reason,
  deliveryChallanId: salesReturns.deliveryChallanId,
  deliveryChallanNumber: deliveryChallans.number,
  customerId: salesReturns.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  customerStateCode: customers.billingStateCode,
  warehouseId: salesReturns.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  createdAt: salesReturns.createdAt,
  updatedAt: salesReturns.updatedAt,
  postedAt: salesReturns.postedAt,
  cancelledAt: salesReturns.cancelledAt,
};

const spec = listSpec<SalesReturnSort>({
  search: [salesReturns.number, customers.name, deliveryChallans.number],
  sort: { number: salesReturns.number, documentDate: salesReturns.documentDate },
  defaultSort: 'documentDate',
  id: salesReturns.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(salesReturns.companyId, t.companyId);

const customerJoin = (t: TenantTx) =>
  and(eq(customers.id, salesReturns.customerId), eq(customers.companyId, t.companyId));
const challanJoin = (t: TenantTx) =>
  and(
    eq(deliveryChallans.id, salesReturns.deliveryChallanId),
    eq(deliveryChallans.companyId, t.companyId),
  );

function selectReturns(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(salesReturns)
    .innerJoin(customers, customerJoin(t))
    .innerJoin(deliveryChallans, challanJoin(t))
    .innerJoin(
      warehouses,
      and(eq(warehouses.id, salesReturns.warehouseId), eq(warehouses.companyId, t.companyId)),
    );
}

function filterWhere(t: TenantTx, query: SalesReturnExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(salesReturns.status, query.status),
    query.customerId === undefined ? undefined : eq(salesReturns.customerId, query.customerId),
    query.deliveryChallanId === undefined
      ? undefined
      : eq(salesReturns.deliveryChallanId, query.deliveryChallanId),
    query.dateFrom === undefined ? undefined : gte(salesReturns.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(salesReturns.documentDate, query.dateTo),
  );
}

export function listSalesReturns(
  t: TenantTx,
  query: SalesReturnListQuery,
): Promise<ListPage<SalesReturnRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectReturns(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      // The search may hit the customer name or challan number: the count joins both.
      const [row] = await t.tx
        .select({ total: count() })
        .from(salesReturns)
        .innerJoin(customers, customerJoin(t))
        .innerJoin(deliveryChallans, challanJoin(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allSalesReturns(
  t: TenantTx,
  query: SalesReturnExportQuery,
): Promise<SalesReturnRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectReturns(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** One return, or null. `forUpdate` locks the return row only. */
export async function findSalesReturn(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<SalesReturnRow | null> {
  const query = selectReturns(t).where(and(inCompany(t), eq(salesReturns.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: salesReturns }) : await query;
  return row ?? null;
}

export function findSalesReturnLines(t: TenantTx, returnId: string): Promise<SalesReturnLineRow[]> {
  return t.tx
    .select({
      id: salesReturnLines.id,
      lineNo: salesReturnLines.lineNo,
      deliveryChallanLineId: salesReturnLines.deliveryChallanLineId,
      itemId: salesReturnLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: salesReturnLines.binId,
      binCode: bins.code,
      binName: bins.name,
      ...lineUnitColumns(salesReturnLines),
    })
    .from(salesReturnLines)
    .innerJoin(items, and(eq(items.id, salesReturnLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, salesReturnLines))
    .leftJoin(bins, and(eq(bins.id, salesReturnLines.binId), eq(bins.companyId, t.companyId)))
    .where(
      and(eq(salesReturnLines.companyId, t.companyId), eq(salesReturnLines.documentId, returnId)),
    )
    .orderBy(asc(salesReturnLines.lineNo));
}

export async function insertSalesReturn(
  t: TenantTx,
  values: SalesReturnHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(salesReturns)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: salesReturns.id });
  if (!row) throw new Error('Sales return insert returned no row');
  return row.id;
}

export async function updateSalesReturn(
  t: TenantTx,
  id: string,
  values: SalesReturnHeaderValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(salesReturns)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(salesReturns.id, id)))
    .returning({ id: salesReturns.id });
  if (updated.length === 0) throw new Error(`Sales return ${id} vanished inside its transaction`);
}

/** Replaces a draft's lines (full input on every save). */
export async function replaceSalesReturnLines(
  t: TenantTx,
  returnId: string,
  lines: readonly SalesReturnLineValues[],
): Promise<void> {
  await t.tx
    .delete(salesReturnLines)
    .where(
      and(eq(salesReturnLines.companyId, t.companyId), eq(salesReturnLines.documentId, returnId)),
    );
  await t.tx.insert(salesReturnLines).values(
    lines.map((line, index) => ({
      ...line,
      companyId: t.companyId,
      documentId: returnId,
      lineNo: index + 1,
    })),
  );
}

/** Deletes a draft (its lines go with it: `ON DELETE CASCADE`). */
export async function deleteSalesReturn(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(salesReturns)
    .where(and(inCompany(t), eq(salesReturns.id, id)))
    .returning({ id: salesReturns.id });
  if (deleted.length === 0) throw new Error(`Sales return ${id} vanished inside its transaction`);
}

export async function markSalesReturnPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(salesReturns)
    .set({ status: 'POSTED', number, postedAt: new Date(), postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(salesReturns.id, id), eq(salesReturns.status, 'DRAFT')))
    .returning({ id: salesReturns.id });
  if (updated.length === 0) throw new Error(`Sales return ${id} is no longer a draft`);
}

export async function markSalesReturnCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(salesReturns)
    .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(salesReturns.id, id), eq(salesReturns.status, 'POSTED')))
    .returning({ id: salesReturns.id });
  if (updated.length === 0) throw new Error(`Sales return ${id} is no longer posted`);
}

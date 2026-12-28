/**
 * Delivery challan queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`
 * (RLS is the second net). Customer and warehouse are INNER joins (always set, same company,
 * checked on save); the sales order is a LEFT join (optional). Every join states the company
 * condition itself (foreign keys skip RLS).
 */
import { and, asc, count, eq, exists, gt, gte, lte, ne, sql, type SQL } from 'drizzle-orm';
import {
  bins,
  customers,
  deliveryChallanLines,
  deliveryChallans,
  items,
  salesOrders,
  salesReturns,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  searchCondition,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  lineUnitValuesOf,
  type LineUnitRow,
  type LineUnitValues,
} from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

// ---------- rows ----------

export interface DeliveryChallanHeaderRow {
  id: string;
  number: string | null;
  documentDate: string;
  /** Guarded by `delivery_challans_status_ck`. */
  status: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
  customerId: string;
  customerCode: string;
  customerName: string;
  /** The customer's BILLING state. */
  customerStateCode: string;
  salesOrderId: string | null;
  salesOrderNumber: string | null;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  vehicleNo: string | null;
  transporter: string | null;
}

export interface DeliveryChallanLineRow extends LineUnitRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  binId: string | null;
  binCode: string | null;
  binName: string | null;
  returnedQty: string;
  salesOrderLineId: string | null;
}

export interface DeliveryChallanHeaderValues {
  customerId: string;
  salesOrderId: string | null;
  documentDate: string;
  warehouseId: string;
  vehicleNo: string | null;
  transporter: string | null;
  notes: string | null;
}

export interface DeliveryChallanLineValues extends LineUnitValues {
  itemId: string;
  binId: string | null;
  salesOrderLineId: string | null;
}

export type DeliveryChallanSort = 'number' | 'documentDate';

export interface DeliveryChallanListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: DeliveryChallanSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  customerId?: string | undefined;
  salesOrderId?: string | undefined;
  returnable?: 'true' | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type DeliveryChallanExportQuery = Omit<DeliveryChallanListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: deliveryChallans.id,
  number: deliveryChallans.number,
  documentDate: deliveryChallans.documentDate,
  status: deliveryChallans.status,
  notes: deliveryChallans.notes,
  createdAt: deliveryChallans.createdAt,
  updatedAt: deliveryChallans.updatedAt,
  postedAt: deliveryChallans.postedAt,
  cancelledAt: deliveryChallans.cancelledAt,
  customerId: deliveryChallans.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  customerStateCode: customers.billingStateCode,
  salesOrderId: deliveryChallans.salesOrderId,
  salesOrderNumber: salesOrders.number,
  warehouseId: deliveryChallans.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  vehicleNo: deliveryChallans.vehicleNo,
  transporter: deliveryChallans.transporter,
};

const inCompany = (t: TenantTx) => eq(deliveryChallans.companyId, t.companyId);
const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, deliveryChallans.customerId), eq(customers.companyId, t.companyId));
const sameCompanyWarehouse = (t: TenantTx) =>
  and(eq(warehouses.id, deliveryChallans.warehouseId), eq(warehouses.companyId, t.companyId));
const sameCompanyOrder = (t: TenantTx) =>
  and(eq(salesOrders.id, deliveryChallans.salesOrderId), eq(salesOrders.companyId, t.companyId));

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(deliveryChallans)
    .innerJoin(customers, sameCompanyCustomer(t))
    .innerJoin(warehouses, sameCompanyWarehouse(t))
    .leftJoin(salesOrders, sameCompanyOrder(t));
}

const spec = listSpec<DeliveryChallanSort>({
  search: [deliveryChallans.number, customers.name],
  sort: { number: deliveryChallans.number, documentDate: deliveryChallans.documentDate },
  defaultSort: 'documentDate',
  id: deliveryChallans.id,
  isActive: null,
});

/**
 * A POSTED challan with something left to return on at least one line: the list form of
 * `GET :id/returnable`, so every document it keeps answers there with at least one line.
 */
function isReturnable(t: TenantTx): SQL | undefined {
  const lineLeft = t.tx
    .select({ one: sql`1` })
    .from(deliveryChallanLines)
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallanLines.documentId, deliveryChallans.id),
        gt(deliveryChallanLines.qty, deliveryChallanLines.returnedQty),
      ),
    );
  return and(eq(deliveryChallans.status, 'POSTED'), exists(lineLeft));
}

function listFilter(t: TenantTx, query: DeliveryChallanExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(deliveryChallans.status, query.status),
    query.customerId === undefined ? undefined : eq(deliveryChallans.customerId, query.customerId),
    query.salesOrderId === undefined
      ? undefined
      : eq(deliveryChallans.salesOrderId, query.salesOrderId),
    query.dateFrom === undefined ? undefined : gte(deliveryChallans.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(deliveryChallans.documentDate, query.dateTo),
    query.returnable === undefined ? undefined : isReturnable(t),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: DeliveryChallanExportQuery) {
  return (limit: number, offset: number): Promise<DeliveryChallanHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listDeliveryChallans(
  t: TenantTx,
  query: DeliveryChallanListQuery,
): Promise<ListPage<DeliveryChallanHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the customer's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(deliveryChallans)
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allDeliveryChallans(
  t: TenantTx,
  query: DeliveryChallanExportQuery,
): Promise<DeliveryChallanHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/** One challan header of the company, or null. `forUpdate` locks the challan row only. */
export async function findDeliveryChallan(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<DeliveryChallanHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(deliveryChallans.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: deliveryChallans }) : await query;
  return row ?? null;
}

/** The challan's lines with their items and units, in line order. */
export function findDeliveryChallanLines(
  t: TenantTx,
  documentId: string,
): Promise<DeliveryChallanLineRow[]> {
  return t.tx
    .select({
      id: deliveryChallanLines.id,
      lineNo: deliveryChallanLines.lineNo,
      itemId: deliveryChallanLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: deliveryChallanLines.binId,
      binCode: bins.code,
      binName: bins.name,
      ...lineUnitColumns(deliveryChallanLines),
      returnedQty: deliveryChallanLines.returnedQty,
      salesOrderLineId: deliveryChallanLines.salesOrderLineId,
    })
    .from(deliveryChallanLines)
    .innerJoin(
      items,
      and(eq(items.id, deliveryChallanLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, deliveryChallanLines))
    .leftJoin(bins, and(eq(bins.id, deliveryChallanLines.binId), eq(bins.companyId, t.companyId)))
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallanLines.documentId, documentId),
      ),
    )
    .orderBy(asc(deliveryChallanLines.lineNo));
}

// ---------- draft writes ----------

export async function insertDeliveryChallan(
  t: TenantTx,
  values: DeliveryChallanHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(deliveryChallans)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: deliveryChallans.id });
  if (!row) throw new Error('Delivery challan insert returned no row');
  return row.id;
}

export async function updateDeliveryChallanHeader(
  t: TenantTx,
  id: string,
  values: DeliveryChallanHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(deliveryChallans)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(deliveryChallans.id, id)))
    .returning({ id: deliveryChallans.id });
  if (!row) throw new Error(`Delivery challan ${id} vanished inside its own transaction`);
}

/** Replaces every line of a draft (line numbers 1…n in the given order). */
export async function replaceDeliveryChallanLines(
  t: TenantTx,
  documentId: string,
  lines: readonly DeliveryChallanLineValues[],
): Promise<void> {
  await t.tx
    .delete(deliveryChallanLines)
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallanLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(deliveryChallanLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      binId: line.binId,
      ...lineUnitValuesOf(line),
      salesOrderLineId: line.salesOrderLineId,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteDeliveryChallanRow(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(deliveryChallans).where(and(inCompany(t), eq(deliveryChallans.id, id)));
}

export async function markDeliveryChallanPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(deliveryChallans)
    .set({ number, status: 'POSTED', postedAt: sql`now()`, postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(deliveryChallans.id, id)));
}

export async function markDeliveryChallanCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(deliveryChallans)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(deliveryChallans.id, id)));
}

// ---------- documents that refer to a challan ----------

export interface DeliveryChallanReferrer {
  kind: 'salesReturn' | 'salesInvoice';
  number: string | null;
}

/**
 * The first non-cancelled sales return or sales invoice (draft or posted) that refers to the
 * challan: a return by `delivery_challan_id`, an invoice through its challan list or one of its
 * lines. Null when there is none. Called after the challan row is locked `FOR UPDATE` (see
 * `sales-common/delivery-challan-reference.ts`).
 */
export async function findDeliveryChallanReferrer(
  t: TenantTx,
  deliveryChallanId: string,
): Promise<DeliveryChallanReferrer | null> {
  const [salesReturn] = await t.tx
    .select({ number: salesReturns.number })
    .from(salesReturns)
    .where(
      and(
        eq(salesReturns.companyId, t.companyId),
        eq(salesReturns.deliveryChallanId, deliveryChallanId),
        ne(salesReturns.status, 'CANCELLED'),
      ),
    )
    .limit(1);
  if (salesReturn) return { kind: 'salesReturn', number: salesReturn.number };

  // Plain SQL with aliases: every column is qualified, so nothing inside the EXISTS can bind to
  // the wrong table.
  const [invoice] = await t.tx.execute<{ number: string | null }>(sql`
    select i.number
      from sales_invoices i
     where i.company_id = ${t.companyId}
       and i.status <> 'CANCELLED'
       and (exists (select 1 from sales_invoice_delivery_challans x
                     where x.sales_invoice_id = i.id
                       and x.company_id = ${t.companyId}
                       and x.delivery_challan_id = ${deliveryChallanId})
         or exists (select 1 from sales_invoice_lines il
                      join delivery_challan_lines dl on dl.id = il.delivery_challan_line_id
                     where il.document_id = i.id
                       and il.company_id = ${t.companyId}
                       and dl.company_id = ${t.companyId}
                       and dl.document_id = ${deliveryChallanId}))
     limit 1`);
  return invoice ? { kind: 'salesInvoice', number: invoice.number } : null;
}

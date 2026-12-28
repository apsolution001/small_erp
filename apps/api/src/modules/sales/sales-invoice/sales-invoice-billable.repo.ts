/**
 * Reads behind the invoice form's challan picker and line prefill (contract `sales/sales-invoice.ts`):
 * the customer's posted challans that still have something to invoice, and one challan's lines
 * with their delivered, returned and invoiced quantities and the price to suggest. Every query
 * filters by `t.companyId` (RLS is the second net); joined rows are limited to the same company.
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  customers,
  deliveryChallanLines,
  deliveryChallans,
  items,
  salesInvoiceLines,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import { searchCondition } from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { LineUnitRow } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

export interface BillableChallanOption {
  id: string;
  number: string;
  documentDate: string;
  warehouseName: string;
}

export interface BillableChallanHeader {
  id: string;
  number: string | null;
  status: string;
  documentDate: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerStateCode: string;
  salesOrderId: string | null;
  salesOrderNumber: string | null;
}

/** The three quantities are in the main unit; the rest is the unit the line was entered in. */
export interface BillableChallanLine extends LineUnitRow {
  id: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  /** Taken back on POSTED sales returns (`numeric` text). */
  returnedQty: string;
  /** Sum on POSTED invoices (`numeric` text). */
  invoicedQty: string;
  /** The SO line's price, per ITS unit; null when the challan line has no SO line. */
  orderRate: string | null;
  orderUomFactor: string | null;
  orderDiscountPct: string | null;
  orderGstRate: string | null;
  /** Per main unit. */
  itemSalePrice: string;
  itemGstRate: string;
}

/** Quantity of a challan line already on POSTED invoices (a correlated sum, `numeric`). */
const invoicedSum = (t: TenantTx) => sql<string>`coalesce((
  select sum(${salesInvoiceLines.qty})
    from ${salesInvoiceLines}
    join ${salesInvoices}
      on ${salesInvoices.id} = ${salesInvoiceLines.documentId}
     and ${salesInvoices.companyId} = ${t.companyId}
   where ${salesInvoiceLines.companyId} = ${t.companyId}
     and ${salesInvoiceLines.deliveryChallanLineId} = ${deliveryChallanLines.id}
     and ${salesInvoices.status} = 'POSTED'
), 0)`;

/**
 * The customer's POSTED challans with something left to invoice on at least one line (delivered −
 * returned − invoiced above 0), newest first, at most `limit`, searched on the challan number.
 */
export function billableChallanOptions(
  t: TenantTx,
  customerId: string,
  q: string | undefined,
  limit: number,
): Promise<BillableChallanOption[]> {
  const somethingLeft = sql`exists (
    select 1 from ${deliveryChallanLines}
     where ${deliveryChallanLines.companyId} = ${t.companyId}
       and ${deliveryChallanLines.documentId} = ${deliveryChallans.id}
       and ${deliveryChallanLines.qty} - ${deliveryChallanLines.returnedQty} > ${invoicedSum(t)}
  )`;
  return t.tx
    .select({
      id: deliveryChallans.id,
      number: sql<string>`coalesce(${deliveryChallans.number}, '')`,
      documentDate: deliveryChallans.documentDate,
      warehouseName: warehouses.name,
    })
    .from(deliveryChallans)
    .innerJoin(
      warehouses,
      and(eq(warehouses.id, deliveryChallans.warehouseId), eq(warehouses.companyId, t.companyId)),
    )
    .where(
      and(
        eq(deliveryChallans.companyId, t.companyId),
        eq(deliveryChallans.customerId, customerId),
        eq(deliveryChallans.status, 'POSTED'),
        searchCondition([deliveryChallans.number], q),
        somethingLeft,
      ),
    )
    .orderBy(desc(deliveryChallans.documentDate), desc(deliveryChallans.number))
    .limit(limit);
}

/** One challan of the company with its customer and sales order, or null. */
export async function findBillableChallan(
  t: TenantTx,
  id: string,
): Promise<BillableChallanHeader | null> {
  const [row] = await t.tx
    .select({
      id: deliveryChallans.id,
      number: deliveryChallans.number,
      status: deliveryChallans.status,
      documentDate: deliveryChallans.documentDate,
      customerId: deliveryChallans.customerId,
      customerCode: customers.code,
      customerName: customers.name,
      customerStateCode: customers.billingStateCode,
      salesOrderId: deliveryChallans.salesOrderId,
      salesOrderNumber: salesOrders.number,
    })
    .from(deliveryChallans)
    .innerJoin(
      customers,
      and(eq(customers.id, deliveryChallans.customerId), eq(customers.companyId, t.companyId)),
    )
    .leftJoin(
      salesOrders,
      and(
        eq(salesOrders.id, deliveryChallans.salesOrderId),
        eq(salesOrders.companyId, t.companyId),
      ),
    )
    .where(and(eq(deliveryChallans.companyId, t.companyId), eq(deliveryChallans.id, id)));
  return row ?? null;
}

/** The challan's lines in line order: returned and invoiced qty, SO line price, item sale price. */
export function findBillableChallanLines(
  t: TenantTx,
  deliveryChallanId: string,
): Promise<BillableChallanLine[]> {
  return t.tx
    .select({
      id: deliveryChallanLines.id,
      itemId: deliveryChallanLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      ...lineUnitColumns(deliveryChallanLines),
      returnedQty: deliveryChallanLines.returnedQty,
      invoicedQty: sql<string>`(${invoicedSum(t)})::text`,
      orderRate: salesOrderLines.rate,
      orderUomFactor: salesOrderLines.uomFactor,
      orderDiscountPct: salesOrderLines.discountPct,
      orderGstRate: salesOrderLines.gstRate,
      itemSalePrice: items.salePrice,
      itemGstRate: items.gstRate,
    })
    .from(deliveryChallanLines)
    .innerJoin(
      items,
      and(eq(items.id, deliveryChallanLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, deliveryChallanLines))
    .leftJoin(
      salesOrderLines,
      and(
        eq(salesOrderLines.id, deliveryChallanLines.salesOrderLineId),
        eq(salesOrderLines.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallanLines.documentId, deliveryChallanId),
      ),
    )
    .orderBy(asc(deliveryChallanLines.lineNo));
}

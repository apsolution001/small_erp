import { and, desc, eq, inArray } from 'drizzle-orm';
import { purchaseOrders, suppliers } from '../../../db/schema/index.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';
import { RECEIVABLE_STATUSES } from '../../purchase/order/order-receiving.js';
import type { WidgetLoader } from './widget-loader.js';

/**
 * Open purchase orders: the ones a goods receipt can still be received against (SENT or
 * PARTLY_RECEIVED). The PO status already follows its lines' received quantities (RECEIVED once
 * every line is in), so no line check is needed. At most 20 rows sorted by date desc.
 */
export const pendingPurchaseOrders: WidgetLoader<'pending-purchase-orders'> = async (t) => {
  const isOpen = and(
    eq(purchaseOrders.companyId, t.companyId),
    inArray(purchaseOrders.status, [...RECEIVABLE_STATUSES]),
  );

  const rows = await t.tx
    .select({
      id: purchaseOrders.id,
      number: purchaseOrders.number,
      documentDate: purchaseOrders.documentDate,
      supplierName: suppliers.name,
      grandTotal: purchaseOrders.grandTotal,
    })
    .from(purchaseOrders)
    .innerJoin(
      suppliers,
      and(eq(suppliers.id, purchaseOrders.supplierId), eq(suppliers.companyId, t.companyId)),
    )
    .where(isOpen)
    .orderBy(desc(purchaseOrders.documentDate))
    .limit(LIST_WIDGET_MAX_ROWS);

  const total = await t.tx.$count(purchaseOrders, isOpen);

  return {
    unit: 'money',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.number ?? '(draft)',
      subtitle: `${row.supplierName} • ${row.documentDate}`,
      value: row.grandTotal,
    })),
    total,
  };
};

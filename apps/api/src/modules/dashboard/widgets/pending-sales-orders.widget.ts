import { and, eq, count, asc, or } from 'drizzle-orm';
import { salesOrders, customers } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';

/** Open sales orders (CONFIRMED or PARTLY_DELIVERED): number, customer, date, amount. */
export const pendingSalesOrders: WidgetLoader<'pending-sales-orders'> = async (t) => {
  const rows = (await t.tx
    .select({
      id: salesOrders.id,
      title: salesOrders.number,
      subtitle: customers.name,
      value: salesOrders.grandTotal,
    })
    .from(salesOrders)
    .innerJoin(
      customers,
      and(eq(customers.id, salesOrders.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(
      and(
        eq(salesOrders.companyId, t.companyId),
        or(eq(salesOrders.status, 'CONFIRMED'), eq(salesOrders.status, 'PARTLY_DELIVERED')),
      ),
    )
    .orderBy(asc(salesOrders.documentDate))
    .limit(LIST_WIDGET_MAX_ROWS)) as unknown as {
    id: string;
    title: string | null;
    subtitle: string | null;
    value: string;
  }[];

  const [totalRow] = await t.tx
    .select({ total: count() })
    .from(salesOrders)
    .where(
      and(
        eq(salesOrders.companyId, t.companyId),
        or(eq(salesOrders.status, 'CONFIRMED'), eq(salesOrders.status, 'PARTLY_DELIVERED')),
      ),
    );

  return {
    unit: 'money',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      subtitle: row.subtitle ?? '',
      value: row.value,
    })),
    total: totalRow?.total ?? 0,
  };
};

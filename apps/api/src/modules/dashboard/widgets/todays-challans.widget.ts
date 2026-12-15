import { and, eq, count, asc } from 'drizzle-orm';
import { deliveryChallans, customers } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';

/** Delivery challans dated today. */
export const todasChallans: WidgetLoader<'todays-challans'> = async (t, { today }) => {
  const rows = (await t.tx
    .select({
      id: deliveryChallans.id,
      title: deliveryChallans.number,
      subtitle: customers.name,
    })
    .from(deliveryChallans)
    .innerJoin(
      customers,
      and(eq(customers.id, deliveryChallans.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(
      and(
        eq(deliveryChallans.companyId, t.companyId),
        eq(deliveryChallans.status, 'POSTED'),
        eq(deliveryChallans.documentDate, today),
      ),
    )
    .orderBy(asc(deliveryChallans.documentDate))
    .limit(LIST_WIDGET_MAX_ROWS)) as unknown as {
    id: string;
    title: string | null;
    subtitle: string | null;
  }[];

  const [totalRow] = await t.tx
    .select({ total: count() })
    .from(deliveryChallans)
    .where(
      and(
        eq(deliveryChallans.companyId, t.companyId),
        eq(deliveryChallans.status, 'POSTED'),
        eq(deliveryChallans.documentDate, today),
      ),
    );

  return {
    unit: 'count',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      subtitle: row.subtitle ?? '',
      value: null,
    })),
    total: totalRow?.total ?? 0,
  };
};

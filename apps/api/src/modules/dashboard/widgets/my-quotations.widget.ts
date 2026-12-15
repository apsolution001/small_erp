import { and, eq, count, desc } from 'drizzle-orm';
import { quotations, customers } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';

/** Open (SENT) quotations created by the current user; drafts and cancelled ones are left out. */
export const myQuotations: WidgetLoader<'my-quotations'> = async (t, { userId }) => {
  const isMineAndOpen = and(
    eq(quotations.companyId, t.companyId),
    eq(quotations.createdBy, userId),
    eq(quotations.status, 'SENT'),
  );

  const rows = await t.tx
    .select({
      id: quotations.id,
      title: quotations.number,
      subtitle: customers.name,
      value: quotations.grandTotal,
    })
    .from(quotations)
    .innerJoin(
      customers,
      and(eq(customers.id, quotations.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(isMineAndOpen)
    .orderBy(desc(quotations.documentDate))
    .limit(LIST_WIDGET_MAX_ROWS);

  const [totalRow] = await t.tx.select({ total: count() }).from(quotations).where(isMineAndOpen);

  return {
    unit: 'money',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      subtitle: row.subtitle,
      value: row.value,
    })),
    total: totalRow?.total ?? 0,
  };
};

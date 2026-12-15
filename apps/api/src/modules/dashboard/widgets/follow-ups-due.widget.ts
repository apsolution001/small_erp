import { and, eq, count, lt, asc, sql } from 'drizzle-orm';
import { followUps, customers, leads } from '../../../db/schema/index.js';
import { FOLLOW_UP_DAY_TIME_ZONE } from '../../crm/follow-up/follow-up.repo.js';
import type { WidgetLoader } from './widget-loader.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';

/** Follow-ups due today or overdue, not done. */
export const followUpsDue: WidgetLoader<'follow-ups-due'> = async (t, { today }) => {
  // 00:00 of tomorrow in India time: everything due strictly before it is due today or overdue.
  const startOfTomorrow = sql`((${today}::date + 1::int)::timestamp at time zone ${FOLLOW_UP_DAY_TIME_ZONE})`;

  const isDue = and(
    eq(followUps.companyId, t.companyId),
    eq(followUps.status, 'PLANNED'),
    lt(followUps.dueAt, startOfTomorrow),
  );

  const rows = (await t.tx
    .select({
      id: followUps.id,
      title: sql<string>`coalesce(${customers.name}, ${leads.personName}, 'Unknown')`,
      subtitle: followUps.type,
    })
    .from(followUps)
    .leftJoin(
      customers,
      and(eq(customers.id, followUps.customerId), eq(customers.companyId, t.companyId)),
    )
    .leftJoin(leads, and(eq(leads.id, followUps.leadId), eq(leads.companyId, t.companyId)))
    .where(isDue)
    .orderBy(asc(followUps.dueAt))
    .limit(LIST_WIDGET_MAX_ROWS)) as unknown as {
    id: string;
    title: string;
    subtitle: string;
  }[];

  const [totalRow] = await t.tx.select({ total: count() }).from(followUps).where(isDue);

  return {
    unit: 'count',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      value: null,
    })),
    total: totalRow?.total ?? 0,
  };
};

import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { CARD_WIDGET_MAX_DETAILS } from '@erp/shared';
import { items, productionEntries, productionEntryLines, uoms } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';

/**
 * Today's production (owner, 2026-12-15). Headline: the number of POSTED production entries dated
 * today. Below it: the finished goods produced by those entries, one figure per item + UOM with
 * its own total quantity (`Steel bracket — 120 pcs`), largest first, at most 5. No combined
 * quantity across items (their units differ).
 */
export const todaysProduction: WidgetLoader<'todays-production'> = async (t, { today }) => {
  const isPostedToday = and(
    eq(productionEntries.companyId, t.companyId),
    eq(productionEntries.status, 'POSTED'),
    eq(productionEntries.documentDate, today),
  );

  const [entries] = await t.tx
    .select({ total: count() })
    .from(productionEntries)
    .where(isPostedToday);

  const fgQty = sql<string>`sum(${productionEntryLines.qty})`;
  const topItems = await t.tx
    .select({
      itemName: items.name,
      uomCode: uoms.code,
      qty: sql<string>`${fgQty}::numeric(15,3)::text`,
    })
    .from(productionEntryLines)
    .innerJoin(
      productionEntries,
      and(eq(productionEntries.id, productionEntryLines.documentId), isPostedToday),
    )
    .innerJoin(
      items,
      and(eq(items.id, productionEntryLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(
      and(eq(productionEntryLines.companyId, t.companyId), eq(productionEntryLines.kind, 'FG')),
    )
    .groupBy(items.id, items.name, uoms.id, uoms.code)
    .orderBy(desc(fgQty), asc(items.name))
    .limit(CARD_WIDGET_MAX_DETAILS);

  return {
    value: String(entries?.total ?? 0),
    unit: 'count',
    details: topItems.map((row) => ({
      label: row.itemName,
      value: row.qty,
      unit: 'quantity',
      suffix: row.uomCode,
    })),
  };
};

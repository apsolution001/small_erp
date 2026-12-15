import { and, desc, eq } from 'drizzle-orm';
import { goodsReceipts, suppliers } from '../../../db/schema/index.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';
import type { WidgetLoader } from './widget-loader.js';

/** Posted goods receipts dated today, at most 20 rows sorted by number desc. */
export const todaysGrns: WidgetLoader<'todays-grns'> = async (t, { today }) => {
  const rows = await t.tx
    .select({
      id: goodsReceipts.id,
      number: goodsReceipts.number,
      supplierName: suppliers.name,
    })
    .from(goodsReceipts)
    .innerJoin(
      suppliers,
      and(eq(suppliers.id, goodsReceipts.supplierId), eq(suppliers.companyId, t.companyId)),
    )
    .where(
      and(
        eq(goodsReceipts.companyId, t.companyId),
        eq(goodsReceipts.status, 'POSTED'),
        eq(goodsReceipts.documentDate, today),
      ),
    )
    .orderBy(desc(goodsReceipts.number))
    .limit(LIST_WIDGET_MAX_ROWS);

  const total = await t.tx.$count(
    goodsReceipts,
    and(
      eq(goodsReceipts.companyId, t.companyId),
      eq(goodsReceipts.status, 'POSTED'),
      eq(goodsReceipts.documentDate, today),
    ),
  );

  return {
    unit: 'count',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.number ?? '(draft)',
      subtitle: row.supplierName,
      value: null,
    })),
    total,
  };
};

import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { stockTransfers, warehouses } from '../../../db/schema/index.js';
import { LIST_WIDGET_MAX_ROWS } from '@erp/shared';
import { addDays } from './dashboard-dates.js';
import type { WidgetLoader } from './widget-loader.js';

/** Days in the window, today included (today-6 .. today). */
const WINDOW_DAYS = 7;

/** Posted stock transfers from the last 7 days (today included), at most 20 rows by date desc. */
export const stockTransfersLoader: WidgetLoader<'stock-transfers'> = async (t, { today }) => {
  const fromWarehouses = alias(warehouses, 'from_warehouses');
  const toWarehouses = alias(warehouses, 'to_warehouses');

  const inWindow = and(
    eq(stockTransfers.companyId, t.companyId),
    eq(stockTransfers.status, 'POSTED'),
    gte(stockTransfers.documentDate, addDays(today, -(WINDOW_DAYS - 1))),
    lte(stockTransfers.documentDate, today),
  );

  const rows = await t.tx
    .select({
      id: stockTransfers.id,
      number: stockTransfers.number,
      documentDate: stockTransfers.documentDate,
      fromWarehouseCode: fromWarehouses.code,
      toWarehouseCode: toWarehouses.code,
    })
    .from(stockTransfers)
    .innerJoin(
      fromWarehouses,
      and(
        eq(fromWarehouses.id, stockTransfers.fromWarehouseId),
        eq(fromWarehouses.companyId, t.companyId),
      ),
    )
    .innerJoin(
      toWarehouses,
      and(
        eq(toWarehouses.id, stockTransfers.toWarehouseId),
        eq(toWarehouses.companyId, t.companyId),
      ),
    )
    .where(inWindow)
    .orderBy(desc(stockTransfers.documentDate))
    .limit(LIST_WIDGET_MAX_ROWS);

  const total = await t.tx.$count(stockTransfers, inWindow);

  return {
    unit: 'count',
    rows: rows.map((row) => ({
      id: row.id,
      title: row.number ?? '(draft)',
      subtitle: `${row.fromWarehouseCode} → ${row.toWarehouseCode} • ${row.documentDate}`,
      value: null,
    })),
    total,
  };
};

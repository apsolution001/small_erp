/**
 * Low Stock report: API hooks and list config (contract `@erp/shared` inventory/inventory.ts,
 * `lowStockQuerySchema` / `lowStockResponseSchema` / `lowStockCountSchema`).
 *
 *   GET /inventory/low-stock?q&page&pageSize&sort&dir     → useReport(query, withRowIds)
 *   GET /inventory/low-stock/export?q&sort&dir            → useExport
 *   GET /inventory/low-stock/count                         → useLowStockCount (menu badge)
 */
import { lowStockQuerySchema, lowStockResponseSchema } from '@erp/shared';
import type { z } from 'zod';
import type { ListConfig } from '@/components/data-table/list-state';
import { createReportApi } from '../report-api';

export const lowStockApi = createReportApi({
  path: '/inventory/low-stock',
  name: 'lowStock',
  schema: lowStockResponseSchema,
  exportFileName: 'low-stock.xlsx',
});

/** Query key of the menu badge count, below the report's key (refreshed with the stock). */
export const lowStockCountKey = [...lowStockApi.keys.all, 'count'] as const;

type LowStockAnswer = z.infer<typeof lowStockResponseSchema>;

/** A report row with the row id the DataTable needs: one row per item. */
export type LowStockRow = LowStockAnswer['items'][number] & { readonly id: string };

/** Gives each row its id: the item's id (one row per item). */
export function withRowIds(
  answer: LowStockAnswer,
): Omit<LowStockAnswer, 'items'> & { items: LowStockRow[] } {
  return { ...answer, items: answer.items.map((row) => ({ ...row, id: row.item.id })) };
}

type LowStockSort = NonNullable<ReturnType<typeof lowStockQuerySchema.parse>['sort']>;

/** Sortable columns (item, shortage) from the shared query schema. */
export const LOW_STOCK_LIST: ListConfig<LowStockSort> = {
  sortable: lowStockQuerySchema.shape.sort.unwrap().options,
};

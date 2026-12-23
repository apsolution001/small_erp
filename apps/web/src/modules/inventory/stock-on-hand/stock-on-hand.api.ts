/**
 * Stock on Hand report: API hooks and list config (contract `@erp/shared` inventory/inventory.ts,
 * `stockOnHandQuerySchema` / `stockOnHandResponseSchema`).
 *
 *   GET /inventory/stock-on-hand?q&itemType&warehouseId&belowReorder&page&pageSize&sort&dir
 *                                                       → useReport(query, withRowIds)
 *   GET /inventory/stock-on-hand/export?<same filters>  → useExport
 */
import { itemTypeSchema, stockOnHandQuerySchema, stockOnHandResponseSchema } from '@erp/shared';
import type { z } from 'zod';
import type { ListConfig } from '@/components/data-table/list-state';
import { isUuid } from '@/components/document/document-list';
import { createReportApi } from '../report-api';

export const stockOnHandApi = createReportApi({
  path: '/inventory/stock-on-hand',
  name: 'stockOnHand',
  schema: stockOnHandResponseSchema,
  exportFileName: 'stock-on-hand.xlsx',
});

type StockOnHandAnswer = z.infer<typeof stockOnHandResponseSchema>;

/** A report row with the row id the DataTable needs: one row per item × warehouse. */
export type StockOnHandRow = StockOnHandAnswer['items'][number] & { readonly id: string };

/** Gives each row its id `<itemId>:<warehouseId>:<binId>` (unique in the report). */
export function withRowIds(
  answer: StockOnHandAnswer,
): Omit<StockOnHandAnswer, 'items'> & { items: StockOnHandRow[] } {
  return {
    ...answer,
    items: answer.items.map((row) => ({
      ...row,
      id: `${row.item.id}:${row.warehouse.id}:${row.bin?.id ?? ''}`,
    })),
  };
}

type StockOnHandSort = NonNullable<ReturnType<typeof stockOnHandQuerySchema.parse>['sort']>;

/** The `belowReorder` filter is a check box: on = `true`, off = not filtered. */
export const BELOW_REORDER_ON = 'true';

/**
 * Sortable columns (item, warehouse, qty) and the fixed-value filters (item type, below reorder),
 * from the shared schemas so they match the API.
 */
export const STOCK_ON_HAND_LIST: ListConfig<StockOnHandSort> = {
  sortable: stockOnHandQuerySchema.shape.sort.unwrap().options,
  filters: { itemType: itemTypeSchema.options, belowReorder: [BELOW_REORDER_ON] },
};

/** Filters kept in the URL: the warehouse and (in a warehouse with bins) the bin. */
export const STOCK_ON_HAND_URL_FILTERS = { warehouseId: isUuid, binId: isUuid };

/**
 * Stock adjustments: API hooks, list config and page paths (contract `@erp/shared`
 * inventory/inventory.ts; hooks from `createDocumentApi`).
 *
 *   GET    /inventory/adjustments?page&pageSize&q&sort&dir&status&reason&warehouseId&dateFrom
 *          &dateTo                                                          → useList
 *   GET    /inventory/adjustments/:id                                      → useRecord
 *   POST   /inventory/adjustments            (DRAFT)                       → useCreate
 *   PATCH  /inventory/adjustments/:id        (DRAFT only)                  → useUpdate
 *   DELETE /inventory/adjustments/:id        (DRAFT only)                  → useDelete
 *   POST   /inventory/adjustments/:id/post   (number; stock IN / OUT)      → usePost
 *   POST   /inventory/adjustments/:id/cancel (reversed; refused if short)  → useCancel
 *   GET    /inventory/adjustments/export?<list filters>                    → useExport
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  adjustmentReasonSchema,
  stockAdjustmentListQuerySchema,
  stockAdjustmentListResponseSchema,
  stockAdjustmentSchema,
  type StockAdjustment,
  type StockAdjustmentInput,
} from '@erp/shared';
import type { z } from 'zod';
import type { ListConfig } from '@/components/data-table/list-state';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export type StockAdjustmentRow = z.infer<typeof stockAdjustmentListResponseSchema>['items'][number];

export const stockAdjustmentApi = createDocumentApi<
  StockAdjustment,
  StockAdjustmentRow,
  StockAdjustmentInput
>({
  path: '/inventory/adjustments',
  key: ['inventory', 'adjustment'],
  recordSchema: stockAdjustmentSchema,
  listSchema: stockAdjustmentListResponseSchema,
  exportFileName: 'stock-adjustments.xlsx',
  related: [['inventory']],
});

const BASE_LIST = documentListConfig(stockAdjustmentListQuerySchema);
type AdjustmentSort = (typeof BASE_LIST.sortable)[number];

/**
 * Sortable columns, the status filter and the reason filter (`?reason=DAMAGE`), all from the shared
 * schemas so they match the API.
 */
export const STOCK_ADJUSTMENT_LIST: ListConfig<AdjustmentSort> = {
  sortable: BASE_LIST.sortable,
  filters: { ...BASE_LIST.filters, reason: adjustmentReasonSchema.options },
};

/** Filters kept in the URL: warehouse and document date range. */
export const STOCK_ADJUSTMENT_URL_FILTERS = { warehouseId: isUuid, ...DATE_RANGE_FILTERS };

export const stockAdjustmentPaths = {
  list: '/inventory/adjustments',
  create: '/inventory/adjustments/new',
  view: (id: string) => `/inventory/adjustments/${id}`,
  edit: (id: string) => `/inventory/adjustments/${id}/edit`,
};

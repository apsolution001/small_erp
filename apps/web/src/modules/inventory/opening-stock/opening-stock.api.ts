/**
 * Opening stock: API hooks, list config and page paths (contract `@erp/shared`
 * inventory/inventory.ts; hooks from `createDocumentApi`).
 *
 *   GET    /inventory/opening-stock?page&pageSize&q&sort&dir&status&warehouseId&dateFrom&dateTo
 *                                                                          → useList
 *   GET    /inventory/opening-stock/:id                                    → useRecord
 *   POST   /inventory/opening-stock            (DRAFT)                     → useCreate
 *   PATCH  /inventory/opening-stock/:id        (DRAFT only)                → useUpdate
 *   DELETE /inventory/opening-stock/:id        (DRAFT only)                → useDelete
 *   POST   /inventory/opening-stock/:id/post   (number; stock IN)          → usePost
 *   POST   /inventory/opening-stock/:id/cancel (stock OUT; refused if used) → useCancel
 *   GET    /inventory/opening-stock/export?<list filters>                  → useExport
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  openingStockListQuerySchema,
  openingStockListResponseSchema,
  openingStockSchema,
  type OpeningStock,
  type OpeningStockInput,
} from '@erp/shared';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export type OpeningStockRow = z.infer<typeof openingStockListResponseSchema>['items'][number];

export const openingStockApi = createDocumentApi<OpeningStock, OpeningStockRow, OpeningStockInput>({
  path: '/inventory/opening-stock',
  key: ['inventory', 'openingStock'],
  recordSchema: openingStockSchema,
  listSchema: openingStockListResponseSchema,
  exportFileName: 'opening-stock.xlsx',
  related: [['inventory']],
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const OPENING_STOCK_LIST = documentListConfig(openingStockListQuerySchema);

/** Filters kept in the URL: warehouse and document date range. */
export const OPENING_STOCK_URL_FILTERS = { warehouseId: isUuid, ...DATE_RANGE_FILTERS };

export const openingStockPaths = {
  list: '/inventory/opening-stock',
  create: '/inventory/opening-stock/new',
  view: (id: string) => `/inventory/opening-stock/${id}`,
  edit: (id: string) => `/inventory/opening-stock/${id}/edit`,
};

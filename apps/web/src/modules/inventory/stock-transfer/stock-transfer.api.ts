/**
 * Stock transfers: API hooks, list config and page paths (contract `@erp/shared`
 * inventory/stock-transfer.ts; hooks from `createDocumentApi`).
 *
 *   GET    /inventory/stock-transfers?page&pageSize&q&sort&dir&status&fromWarehouseId
 *          &toWarehouseId&dateFrom&dateTo                                    → useList
 *   GET    /inventory/stock-transfers/:id                                   → useRecord
 *   POST   /inventory/stock-transfers            (DRAFT)                    → useCreate
 *   PATCH  /inventory/stock-transfers/:id        (DRAFT only)               → useUpdate
 *   DELETE /inventory/stock-transfers/:id        (DRAFT only)               → useDelete
 *   POST   /inventory/stock-transfers/:id/post   (number; OUT of FROM, IN to TO) → usePost
 *   POST   /inventory/stock-transfers/:id/cancel (reversed; refused if short)    → useCancel
 *   GET    /inventory/stock-transfers/export?<list filters>                 → useExport
 *
 * Posting or cancelling changes the stock, so every `['inventory']` cache (the reports, the low
 * stock count) is refreshed too.
 */
import {
  stockTransferListQuerySchema,
  stockTransferListResponseSchema,
  stockTransferSchema,
  type StockTransfer,
  type StockTransferInput,
} from '@erp/shared';
import type { z } from 'zod';
import type { ListConfig } from '@/components/data-table/list-state';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export type StockTransferRow = z.infer<typeof stockTransferListResponseSchema>['items'][number];

export const stockTransferApi = createDocumentApi<
  StockTransfer,
  StockTransferRow,
  StockTransferInput
>({
  path: '/inventory/stock-transfers',
  key: ['inventory', 'stockTransfer'],
  recordSchema: stockTransferSchema,
  listSchema: stockTransferListResponseSchema,
  exportFileName: 'stock-transfers.xlsx',
  related: [['inventory']],
});

const BASE_LIST = documentListConfig(stockTransferListQuerySchema);
type TransferSort = (typeof BASE_LIST.sortable)[number];

/** Sortable columns and the status filter, from the shared schema so they match the API. */
export const STOCK_TRANSFER_LIST: ListConfig<TransferSort> = BASE_LIST;

/** Filters kept in the URL: the FROM and TO warehouses and the document date range. */
export const STOCK_TRANSFER_URL_FILTERS = {
  fromWarehouseId: isUuid,
  toWarehouseId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const stockTransferPaths = {
  list: '/inventory/stock-transfers',
  create: '/inventory/stock-transfers/new',
  view: (id: string) => `/inventory/stock-transfers/${id}`,
  edit: (id: string) => `/inventory/stock-transfers/${id}/edit`,
};

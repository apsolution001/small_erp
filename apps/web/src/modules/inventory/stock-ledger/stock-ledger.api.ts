/**
 * Stock Ledger report: API hooks, list config and page paths (contract `@erp/shared`
 * inventory/inventory.ts, `stockLedgerQuerySchema` / `stockLedgerResponseSchema`).
 *
 *   GET /inventory/stock-ledger?itemId&warehouseId&dateFrom&dateTo&page&pageSize&sort&dir
 *                                                     → useReport (item required: nothing without)
 *   GET /inventory/stock-ledger/export?<same filters> → useExport
 *
 * Other screens open the ledger of an item (and warehouse) with `stockLedgerPaths.forItem`.
 */
import { stockLedgerQuerySchema, stockLedgerResponseSchema } from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { DATE_RANGE_FILTERS, isUuid } from '@/components/document/document-list';
import { createReportApi } from '../report-api';

export const stockLedgerApi = createReportApi({
  path: '/inventory/stock-ledger',
  name: 'stockLedger',
  schema: stockLedgerResponseSchema,
  exportFileName: 'stock-ledger.xlsx',
});

type StockLedgerSort = NonNullable<ReturnType<typeof stockLedgerQuerySchema.parse>['sort']>;

/** Sortable by date only (oldest first by default), from the shared query schema. */
export const STOCK_LEDGER_LIST: ListConfig<StockLedgerSort> = {
  sortable: stockLedgerQuerySchema.shape.sort.unwrap().options,
};

/** Filters kept in the URL: the item (required), warehouse, bin and posting date range. */
export const STOCK_LEDGER_URL_FILTERS = {
  itemId: isUuid,
  warehouseId: isUuid,
  binId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const stockLedgerPaths = {
  /** The ledger of one item, in one warehouse when given (Stock on Hand and Low Stock rows). */
  forItem: (itemId: string, warehouseId?: string, binId?: string) => {
    const params = new URLSearchParams({ itemId });
    if (warehouseId !== undefined) params.set('warehouseId', warehouseId);
    if (warehouseId !== undefined && binId !== undefined) params.set('binId', binId);
    return `/inventory/stock-ledger?${params.toString()}`;
  },
};

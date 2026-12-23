/**
 * Receipts: API hooks, list config and page paths (contract `@erp/shared` accounts/receipt.ts;
 * hooks from `createDocumentApi`). Mirrors `payment.api.ts`.
 *
 *   GET    /accounts/receipts?page&pageSize&q&sort&dir&status&customerId&mode&dateFrom&dateTo → useList
 *   GET    /accounts/receipts/:id                                    → useRecord
 *   POST   /accounts/receipts            (DRAFT)                     → useCreate
 *   PATCH  /accounts/receipts/:id        (DRAFT only)                → useUpdate
 *   DELETE /accounts/receipts/:id        (DRAFT only)                → useDelete
 *   POST   /accounts/receipts/:id/post   (number; invoices paid)     → usePost
 *   POST   /accounts/receipts/:id/cancel (invoices' paid amounts back) → useCancel
 *   GET    /accounts/receipts/export?<list filters>                  → useExport
 *   GET    /accounts/receipts/open-items?customerId&asOf             → useReceivableOpenItems
 *
 * Posting or cancelling changes invoices' paid amounts and every accounts report, so the sales
 * invoice caches and the whole `['accounts']` prefix are refreshed too.
 */
import {
  receiptListQuerySchema,
  receiptListResponseSchema,
  receiptSchema,
  receivableOpenItemsSchema,
  type Receipt,
  type ReceiptInput,
} from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import { api } from '@/core/api/client';
import { ACCOUNTS_KEY } from '../report-api';

export type ReceiptRow = z.infer<typeof receiptListResponseSchema>['items'][number];

export const receiptApi = createDocumentApi<Receipt, ReceiptRow, ReceiptInput>({
  path: '/accounts/receipts',
  key: ['accounts', 'receipt'],
  recordSchema: receiptSchema,
  listSchema: receiptListResponseSchema,
  exportFileName: 'receipts.xlsx',
  related: [['sales', 'invoice'], ACCOUNTS_KEY],
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const RECEIPT_LIST = {
  ...documentListConfig(receiptListQuerySchema),
  filters: {
    status: receiptListQuerySchema.shape.status.unwrap().options,
    mode: receiptListQuerySchema.shape.mode.unwrap().options,
  },
};

/** Filters kept in the URL: customer and receipt date range. */
export const RECEIPT_URL_FILTERS = { customerId: isUuid, ...DATE_RANGE_FILTERS };

export const receiptPaths = {
  list: '/accounts/receipts',
  create: '/accounts/receipts/new',
  view: (id: string) => `/accounts/receipts/${id}`,
  edit: (id: string) => `/accounts/receipts/${id}/edit`,
};

export const receivableOpenItemsKey = (customerId: string, asOf: string) =>
  [...receiptApi.keys.all, 'open-items', customerId, asOf] as const;

/**
 * The customer's invoices and opening balance a receipt dated `asOf` can settle (oldest due
 * first) and its money on account. Nothing is asked until a customer and a valid date are set.
 */
export function useReceivableOpenItems(customerId: string, asOf: string, enabled: boolean) {
  const ready = enabled && isUuid(customerId) && /^\d{4}-\d{2}-\d{2}$/.test(asOf);
  return useQuery({
    queryKey: receivableOpenItemsKey(customerId, asOf),
    queryFn: ({ signal }) =>
      api.get('/accounts/receipts/open-items', receivableOpenItemsSchema, {
        query: { customerId, asOf },
        signal,
      }),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
}

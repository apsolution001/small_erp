/**
 * Purchase returns: API hooks, list config and page paths (contract `@erp/shared`
 * purchase/purchase.ts; hooks from `createDocumentApi`).
 *
 *   GET    /purchase/returns?page&pageSize&q&sort&dir&status&supplierId&dateFrom&dateTo   → useList
 *   GET    /purchase/returns/:id                                                     → useRecord
 *   POST   /purchase/returns            (DRAFT)                                      → useCreate
 *   PATCH  /purchase/returns/:id        (DRAFT only)                                 → useUpdate
 *   DELETE /purchase/returns/:id        (DRAFT only)                                 → useDelete
 *   POST   /purchase/returns/:id/post   (number; stock OUT; refused if short)        → usePost
 *   POST   /purchase/returns/:id/cancel (stock back IN)                              → useCancel
 *   GET    /purchase/returns/export?<list filters>                                   → useExport
 *   GET    /purchase/receipts/:id/returnable (GRN lines left to return)              → useReturnable
 *
 * Posting or cancelling a return changes its GRN's returned quantities and the stock, so those
 * caches are refreshed too.
 */
import {
  goodsReceiptReturnableSchema,
  purchaseReturnListQuerySchema,
  purchaseReturnListResponseSchema,
  purchaseReturnSchema,
  type PurchaseReturn,
  type PurchaseReturnInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import { api } from '@/core/api/client';

export type PurchaseReturnRow = z.infer<typeof purchaseReturnListResponseSchema>['items'][number];
export type GoodsReceiptReturnable = z.infer<typeof goodsReceiptReturnableSchema>;

const documentApi = createDocumentApi<PurchaseReturn, PurchaseReturnRow, PurchaseReturnInput>({
  path: '/purchase/returns',
  key: ['purchase', 'return'],
  recordSchema: purchaseReturnSchema,
  listSchema: purchaseReturnListResponseSchema,
  exportFileName: 'purchase-returns.xlsx',
  related: [['purchase', 'receipt'], ['inventory']],
  // Posting not required: a save moves stock and the receipt's returned quantities.
  relatedOnSave: true,
});

/**
 * `GET /purchase/receipts/:id/returnable`: the GRN's lines with quantity still to return (none
 * unless the GRN is POSTED). Always asked afresh (`staleTime` 0): another return may have been
 * posted meanwhile. The key sits under `['purchase', 'receipt']`, so a return or GRN post / cancel
 * refreshes it. Also used with `queryClient.query(...)` when the return form picks a GRN.
 */
export function returnableQuery(goodsReceiptId: string) {
  return {
    queryKey: ['purchase', 'receipt', 'returnable', goodsReceiptId] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`/purchase/receipts/${goodsReceiptId}/returnable`, goodsReceiptReturnableSchema, {
        signal,
      }),
    staleTime: 0,
  };
}

export const purchaseReturnApi = {
  ...documentApi,

  /** The returnable lines of a GRN; `null` requests nothing. */
  useReturnable(goodsReceiptId: string | null) {
    return useQuery({
      ...returnableQuery(goodsReceiptId ?? ''),
      enabled: goodsReceiptId !== null,
    });
  },
};

/** Sortable columns and the status filter come from the shared list query schema. */
export const PURCHASE_RETURN_LIST = documentListConfig(purchaseReturnListQuerySchema);

/** Filters kept in the URL: supplier and document date range. */
export const PURCHASE_RETURN_URL_FILTERS = { supplierId: isUuid, ...DATE_RANGE_FILTERS };

export const purchaseReturnPaths = {
  list: '/purchase/returns',
  create: '/purchase/returns/new',
  view: (id: string) => `/purchase/returns/${id}`,
  edit: (id: string) => `/purchase/returns/${id}/edit`,
};

/**
 * Purchase bills: API hooks, list config and page paths (contract `@erp/shared`
 * purchase/purchase.ts; hooks from `createDocumentApi`).
 *
 *   GET    /purchase/bills?page&pageSize&q&sort&dir&status&supplierId&dateFrom&dateTo   → useList
 *   GET    /purchase/bills/:id                                                     → useRecord
 *   POST   /purchase/bills            (DRAFT)                                      → useCreate
 *   PATCH  /purchase/bills/:id        (DRAFT only)                                 → useUpdate
 *   DELETE /purchase/bills/:id        (DRAFT only)                                 → useDelete
 *   POST   /purchase/bills/:id/post   (number; no stock moves)                     → usePost
 *   POST   /purchase/bills/:id/cancel                                              → useCancel
 *   GET    /purchase/bills/export?<list filters>                                   → useExport
 *
 * A bill moves no stock, but posting or cancelling one changes how much of its GRN lines is still
 * left to bill, so the goods receipt caches are refreshed too.
 */
import {
  goodsReceiptSchema,
  purchaseBillListQuerySchema,
  purchaseBillListResponseSchema,
  purchaseBillSchema,
  purchaseOrderSchema,
  type PurchaseBill,
  type PurchaseBillInput,
} from '@erp/shared';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import { api } from '@/core/api/client';
import { purchaseOrderApi } from '../order/order.api';
import { goodsReceiptApi } from '../receipt/receipt.api';

export type PurchaseBillRow = z.infer<typeof purchaseBillListResponseSchema>['items'][number];

export const purchaseBillApi = createDocumentApi<PurchaseBill, PurchaseBillRow, PurchaseBillInput>({
  path: '/purchase/bills',
  key: ['purchase', 'bill'],
  recordSchema: purchaseBillSchema,
  listSchema: purchaseBillListResponseSchema,
  exportFileName: 'purchase-bills.xlsx',
  // A bill also decides whether its order is still `editable`.
  related: [
    ['purchase', 'receipt'],
    ['purchase', 'order'],
  ],
  relatedOnSave: true,
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const PURCHASE_BILL_LIST = documentListConfig(purchaseBillListQuerySchema);

/** Filters kept in the URL: supplier and document date range. */
export const PURCHASE_BILL_URL_FILTERS = { supplierId: isUuid, ...DATE_RANGE_FILTERS };

export const purchaseBillPaths = {
  list: '/purchase/bills',
  create: '/purchase/bills/new',
  view: (id: string) => `/purchase/bills/${id}`,
  edit: (id: string) => `/purchase/bills/${id}/edit`,
};

/**
 * One goods receipt, in the same cache entry as the GRN View page (`goodsReceiptApi.useRecord`).
 * The bill form reads the chosen GRNs' lines from it (prefill, "Received" and "Returned" columns).
 */
export function goodsReceiptQuery(id: string) {
  return {
    queryKey: goodsReceiptApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`/purchase/receipts/${id}`, goodsReceiptSchema, { signal }),
  };
}

/** One purchase order, in the same cache entry as the PO View page (rates of a GRN's PO lines). */
export function purchaseOrderQuery(id: string) {
  return {
    queryKey: purchaseOrderApi.keys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`/purchase/orders/${id}`, purchaseOrderSchema, { signal }),
  };
}

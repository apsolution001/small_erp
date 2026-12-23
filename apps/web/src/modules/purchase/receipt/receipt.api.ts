/**
 * Goods receipts (GRN): API hooks, list config, status kinds and page paths (contract
 * `@erp/shared` purchase/purchase.ts; hooks from `createDocumentApi`).
 *
 *   GET    /purchase/receipts?page&pageSize&q&sort&dir&status&supplierId&purchaseOrderId
 *          &dateFrom&dateTo                                                  → useList
 *   GET    /purchase/receipts/:id                                            → useRecord
 *   POST   /purchase/receipts            (DRAFT)                             → useCreate
 *   PATCH  /purchase/receipts/:id        (DRAFT only)                        → useUpdate
 *   DELETE /purchase/receipts/:id        (DRAFT only)                        → useDelete
 *   POST   /purchase/receipts/:id/post   (number; stock IN)                  → usePost
 *   POST   /purchase/receipts/:id/cancel (stock OUT again; refused if short) → useCancel
 *   GET    /purchase/receipts/export?<list filters>                          → useExport
 *
 * Posting or cancelling a GRN changes its PO's received quantities and the stock, so those caches
 * are refreshed too.
 */
import {
  goodsReceiptListQuerySchema,
  goodsReceiptListResponseSchema,
  goodsReceiptSchema,
  type GoodsReceipt,
  type GoodsReceiptInput,
} from '@erp/shared';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export type GoodsReceiptRow = z.infer<typeof goodsReceiptListResponseSchema>['items'][number];

export const goodsReceiptApi = createDocumentApi<GoodsReceipt, GoodsReceiptRow, GoodsReceiptInput>({
  path: '/purchase/receipts',
  key: ['purchase', 'receipt'],
  recordSchema: goodsReceiptSchema,
  listSchema: goodsReceiptListResponseSchema,
  exportFileName: 'goods-receipts.xlsx',
  related: [['purchase', 'order'], ['inventory']],
  // Posting not required: a save moves stock and the order's received quantities. Any receipt also
  // decides whether its order is still `editable`.
  relatedOnSave: true,
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const GOODS_RECEIPT_LIST = documentListConfig(goodsReceiptListQuerySchema);

/** Filters kept in the URL: supplier, purchase order and document date range. */
export const GOODS_RECEIPT_URL_FILTERS = {
  supplierId: isUuid,
  purchaseOrderId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const goodsReceiptPaths = {
  list: '/purchase/receipts',
  create: '/purchase/receipts/new',
  /** A new GRN for a PO's pending lines (the PO View page's "Receive goods"). */
  createFromOrder: (purchaseOrderId: string) =>
    `/purchase/receipts/new?purchaseOrderId=${encodeURIComponent(purchaseOrderId)}`,
  /** The GRNs of one PO. */
  listForOrder: (purchaseOrderId: string) =>
    `/purchase/receipts?purchaseOrderId=${encodeURIComponent(purchaseOrderId)}`,
  view: (id: string) => `/purchase/receipts/${id}`,
  edit: (id: string) => `/purchase/receipts/${id}/edit`,
};

/** The Purchase Return screen's "new return for this GRN" page (built by the returns screen). */
export function newReturnPath(goodsReceiptId: string): string {
  return `/purchase/returns/new?goodsReceiptId=${encodeURIComponent(goodsReceiptId)}`;
}

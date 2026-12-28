/**
 * Purchase orders: API hooks, list config, status labels / kinds and page paths (contract
 * `@erp/shared` purchase/purchase.ts; hooks from `createDocumentApi`).
 *
 *   GET    /purchase/orders?page&pageSize&q&sort&dir&status&supplierId&dateFrom&dateTo   → useList
 *   GET    /purchase/orders/:id                                                     → useRecord
 *   POST   /purchase/orders            (DRAFT, or SENT: posting not required)       → useCreate
 *   PATCH  /purchase/orders/:id        (while `editable`)                           → useUpdate
 *   DELETE /purchase/orders/:id        (DRAFT only)                                 → useDelete
 *   POST   /purchase/orders/:id/post   (number; status SENT)                        → usePost
 *   POST   /purchase/orders/:id/cancel                                              → useCancel
 *   GET    /purchase/orders/export?<list filters>                                   → useExport
 *   GET    /purchase/orders/:id/pending (lines still to receive, for a new GRN)     → usePending
 *   GET    /purchase/orders/:id/pdf     (A4 PDF)                    → purchaseOrderPdfPath
 */
import {
  purchaseOrderListQuerySchema,
  purchaseOrderListResponseSchema,
  purchaseOrderPendingSchema,
  purchaseOrderSchema,
  type PurchaseOrder,
  type PurchaseOrderInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import type { DocumentStatusKind } from '@/components/document/document-status';
import { api } from '@/core/api/client';

const PATH = '/purchase/orders';

export type PurchaseOrderRow = z.infer<typeof purchaseOrderListResponseSchema>['items'][number];
export type PurchaseOrderStatus = PurchaseOrder['status'];

const documentApi = createDocumentApi<PurchaseOrder, PurchaseOrderRow, PurchaseOrderInput>({
  path: PATH,
  key: ['purchase', 'order'],
  recordSchema: purchaseOrderSchema,
  listSchema: purchaseOrderListResponseSchema,
  exportFileName: 'purchase-orders.xlsx',
  // Saving posts the order when posting is not required: the dashboard's figures count it.
  relatedOnSave: true,
});

/**
 * `GET /purchase/orders/:id/pending`: the PO's lines with quantity still to receive (a new GRN).
 * Always asked afresh (`staleTime` 0): another receipt may have been posted meanwhile. Also used
 * with `queryClient.query(...)` when a GRN form picks a PO.
 */
export function purchaseOrderPendingQuery(id: string) {
  return {
    queryKey: [...documentApi.keys.all, 'pending', id] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${PATH}/${id}/pending`, purchaseOrderPendingSchema, { signal }),
    staleTime: 0,
  };
}

/** `GET /purchase/orders/:id/pdf`: the PO as an A4 PDF (`DocumentPdfButton`). */
export function purchaseOrderPdfPath(id: string): string {
  return `${PATH}/${id}/pdf`;
}

export const purchaseOrderApi = {
  ...documentApi,

  /** The pending lines of a PO; `null` requests nothing. */
  usePending(id: string | null) {
    return useQuery({ ...purchaseOrderPendingQuery(id ?? ''), enabled: id !== null });
  },
};

/** Sortable columns and the status filter come from the shared list query schema. */
export const PURCHASE_ORDER_LIST = documentListConfig(purchaseOrderListQuerySchema);

/** Filters kept in the URL: supplier and document date range. */
export const PURCHASE_ORDER_URL_FILTERS = { supplierId: isUuid, ...DATE_RANGE_FILTERS };

export const PURCHASE_ORDER_STATUS_KINDS: Readonly<
  Record<PurchaseOrderStatus, DocumentStatusKind>
> = {
  DRAFT: 'draft',
  SENT: 'open',
  PARTLY_RECEIVED: 'open',
  RECEIVED: 'done',
  CANCELLED: 'cancelled',
};

/** Goods can be received against a PO in these statuses (`GET …/:id/pending` has lines). */
export function canReceiveAgainst(status: PurchaseOrderStatus): boolean {
  return status === 'SENT' || status === 'PARTLY_RECEIVED';
}

/** Why an order that is not `editable` can't be edited (`DocumentNotEditable`). */
export function purchaseOrderLockedReason(status: PurchaseOrderStatus): string {
  return status === 'CANCELLED'
    ? 'This purchase order is cancelled. Make a new one instead.'
    : 'This purchase order is already sent and can no longer be changed. If nothing was received yet, you can cancel it and make a new one in its place.';
}

export const purchaseOrderPaths = {
  list: '/purchase/orders',
  create: '/purchase/orders/new',
  view: (id: string) => `/purchase/orders/${id}`,
  edit: (id: string) => `/purchase/orders/${id}/edit`,
};

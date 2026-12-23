/**
 * Delivery challans: API hooks, list config and page paths (contract `@erp/shared`
 * sales/delivery-challan.ts; hooks from `createDocumentApi`).
 *
 *   GET    /sales/delivery-challans?page&pageSize&q&sort&dir&status&customerId&salesOrderId
 *          &dateFrom&dateTo                                                     → useList
 *   GET    /sales/delivery-challans/:id                                         → useRecord
 *   POST   /sales/delivery-challans            (DRAFT)                          → useCreate
 *   PATCH  /sales/delivery-challans/:id        (DRAFT only)                     → useUpdate
 *   DELETE /sales/delivery-challans/:id        (DRAFT only)                     → useDelete
 *   POST   /sales/delivery-challans/:id/post   (number; SO qty; stock OUT)      → usePost
 *   POST   /sales/delivery-challans/:id/cancel (SO qty back; stock IN again)    → useCancel
 *   GET    /sales/delivery-challans/export?<list filters>                       → useExport
 *   GET    /sales/delivery-challans/:id/pdf    (A4 PDF)                    → deliveryChallanPdfPath
 *
 * Posting or cancelling a challan changes its SO's delivered quantities and the stock, so those
 * caches are refreshed too. The SO's pending lines (`GET /sales/orders/:id/pending`) are read here
 * by URL with the shared `salesOrderPendingSchema`, under the sales order's key prefix, so the same
 * refresh covers them.
 */
import {
  deliveryChallanListQuerySchema,
  deliveryChallanListResponseSchema,
  deliveryChallanSchema,
  salesOrderPendingSchema,
  type DeliveryChallan,
  type DeliveryChallanInput,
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
import { salesInvoicePaths } from '../sales-invoice/sales-invoice.api';
import { salesReturnPaths } from '../sales-return/sales-return.api';

export type DeliveryChallanRow = z.infer<typeof deliveryChallanListResponseSchema>['items'][number];
export type SalesOrderPending = z.infer<typeof salesOrderPendingSchema>;

export const deliveryChallanApi = createDocumentApi<
  DeliveryChallan,
  DeliveryChallanRow,
  DeliveryChallanInput
>({
  path: '/sales/delivery-challans',
  key: ['sales', 'deliveryChallan'],
  recordSchema: deliveryChallanSchema,
  listSchema: deliveryChallanListResponseSchema,
  exportFileName: 'delivery-challans.xlsx',
  related: [['sales', 'order'], ['inventory']],
  // Already a draft challan stops its sales order from being edited.
  relatedOnSave: true,
});

/**
 * `GET /sales/orders/:id/pending`: the SO's lines with quantity still free for a challan. Goods on
 * draft challans are taken, except on `exceptChallanId`, the draft being edited.
 * Always asked afresh (`staleTime` 0): another challan may have been saved meanwhile. Also used
 * with `queryClient.query(...)` when the challan form picks an SO.
 */
export function salesOrderPendingQuery(id: string, exceptChallanId?: string) {
  return {
    queryKey: ['sales', 'order', 'pending', id, exceptChallanId ?? null] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`/sales/orders/${id}/pending`, salesOrderPendingSchema, {
        query: { exceptChallanId },
        signal,
      }),
    staleTime: 0,
  };
}

/** The pending lines of an SO; `null` requests nothing. */
export function useSalesOrderPending(id: string | null, exceptChallanId?: string) {
  return useQuery({
    ...salesOrderPendingQuery(id ?? '', exceptChallanId),
    enabled: id !== null,
    refetchOnMount: 'always',
  });
}

/** Sortable columns and the status filter come from the shared list query schema. */
export const DELIVERY_CHALLAN_LIST = documentListConfig(deliveryChallanListQuerySchema);

/** Filters kept in the URL: customer, sales order and document date range. */
export const DELIVERY_CHALLAN_URL_FILTERS = {
  customerId: isUuid,
  salesOrderId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const deliveryChallanPaths = {
  list: '/sales/delivery-challans',
  create: '/sales/delivery-challans/new',
  /** A new challan for an SO's pending lines (the SO View page's "Deliver goods"). */
  createFromOrder: (salesOrderId: string) =>
    `/sales/delivery-challans/new?salesOrderId=${encodeURIComponent(salesOrderId)}`,
  /** The challans of one SO. */
  listForOrder: (salesOrderId: string) =>
    `/sales/delivery-challans?salesOrderId=${encodeURIComponent(salesOrderId)}`,
  view: (id: string) => `/sales/delivery-challans/${id}`,
  edit: (id: string) => `/sales/delivery-challans/${id}/edit`,
};

/** `GET /sales/delivery-challans/:id/pdf`: the challan as an A4 PDF (`DocumentPdfButton`). */
export function deliveryChallanPdfPath(id: string): string {
  return `/sales/delivery-challans/${id}/pdf`;
}

/** The Sales Invoice screen's "new invoice for this challan" page (built by the invoice screen). */
export function newInvoicePath(deliveryChallanId: string): string {
  return `${salesInvoicePaths.create}?deliveryChallanId=${encodeURIComponent(deliveryChallanId)}`;
}

/** The Sales Return screen's "new return for this challan" page (built by the returns screen). */
export function newReturnPath(deliveryChallanId: string): string {
  return `${salesReturnPaths.create}?deliveryChallanId=${encodeURIComponent(deliveryChallanId)}`;
}

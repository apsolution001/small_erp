/**
 * Sales orders: API hooks, list config, status kinds and page paths (contract `@erp/shared`
 * sales/sales-order.ts; hooks from `createDocumentApi`).
 *
 *   GET    /sales/orders?page&pageSize&q&sort&dir&status&customerId&quotationId&dateFrom&dateTo → useList
 *   GET    /sales/orders/:id                                                       → useRecord
 *   POST   /sales/orders            (DRAFT, or CONFIRMED without posting)          → useCreate
 *   PATCH  /sales/orders/:id        (while `editable`)                             → useUpdate
 *   DELETE /sales/orders/:id        (DRAFT only)                                   → useDelete
 *   POST   /sales/orders/:id/post   (number; status CONFIRMED)                     → usePost
 *   POST   /sales/orders/:id/cancel (refused once anything was delivered)          → useCancel
 *   GET    /sales/orders/export?<list filters>                                     → useExport
 *   GET    /sales/orders/:id/pending (lines still to deliver, for a new challan)   → usePending
 *
 * A sales order never moves stock. Every write also refreshes the quotations (one quotation, one
 * sales order: a write takes or frees one) and the challan form's order dropdown (a save may answer
 * a CONFIRMED order).
 * Other screens already link here (menu, related documents), so the page paths stay as they are.
 */
import {
  salesOrderListQuerySchema,
  salesOrderListResponseSchema,
  salesOrderPendingSchema,
  salesOrderSchema,
  type Quotation,
  type SalesOrder,
  type SalesOrderInput,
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
import { deliveryChallanPaths } from '../delivery-challan/delivery-challan.api';

const PATH = '/sales/orders';

export type SalesOrderRow = z.infer<typeof salesOrderListResponseSchema>['items'][number];
export type SalesOrderStatus = SalesOrder['status'];

const documentApi = createDocumentApi<SalesOrder, SalesOrderRow, SalesOrderInput>({
  path: PATH,
  key: ['sales', 'order'],
  recordSchema: salesOrderSchema,
  listSchema: salesOrderListResponseSchema,
  exportFileName: 'sales-orders.xlsx',
  related: [
    ['sales', 'quotation'],
    ['sales', 'order', 'open-options'],
  ],
  relatedOnSave: true,
});

/**
 * `GET /sales/orders/:id/pending`: the order's lines with quantity still to deliver (a new
 * challan). Always asked afresh (`staleTime` 0): another challan may have been posted meanwhile.
 */
export function salesOrderPendingQuery(id: string) {
  return {
    queryKey: [...documentApi.keys.all, 'pending', id] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(`${PATH}/${id}/pending`, salesOrderPendingSchema, { signal }),
    staleTime: 0,
  };
}

export const salesOrderApi = {
  ...documentApi,

  /** The pending lines of an order; `null` requests nothing. */
  usePending(id: string | null) {
    return useQuery({ ...salesOrderPendingQuery(id ?? ''), enabled: id !== null });
  },
};

/** Sortable columns and the status filter come from the shared list query schema. */
export const SALES_ORDER_LIST = documentListConfig(salesOrderListQuerySchema);

/** Filters kept in the URL: customer, quotation and document date range. */
export const SALES_ORDER_URL_FILTERS = {
  customerId: isUuid,
  quotationId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const SALES_ORDER_STATUS_KINDS: Readonly<Record<SalesOrderStatus, DocumentStatusKind>> = {
  DRAFT: 'draft',
  CONFIRMED: 'open',
  PARTLY_DELIVERED: 'open',
  DELIVERED: 'done',
  CANCELLED: 'cancelled',
};

/** Goods can be delivered against an order in these statuses (`GET …/:id/pending` has lines). */
export function canDeliverAgainst(status: SalesOrderStatus): boolean {
  return status === 'CONFIRMED' || status === 'PARTLY_DELIVERED';
}

/** Why an order that is not `editable` can't be edited (`DocumentNotEditable`). */
export function salesOrderLockedReason(status: SalesOrderStatus): string {
  return status === 'CANCELLED'
    ? 'This sales order is cancelled. Make a new one instead.'
    : 'This sales order is already confirmed and can no longer be changed. If nothing was delivered yet, you can cancel it and make a new one in its place.';
}

/** The link to a quotation's sales order: "Open sales order SOR-…"; a draft has no number yet. */
export function openSalesOrderLabel(order: NonNullable<Quotation['salesOrder']>): string {
  return order.number === null ? 'Open draft sales order' : `Open sales order ${order.number}`;
}

/** The delivery challan form opened from an order (it fills the order's pending lines). */
export function createChallanFromOrderPath(salesOrderId: string): string {
  return `${deliveryChallanPaths.create}?salesOrderId=${encodeURIComponent(salesOrderId)}`;
}

export const salesOrderPaths = {
  list: '/sales/orders',
  create: '/sales/orders/new',
  view: (id: string) => `/sales/orders/${id}`,
  edit: (id: string) => `/sales/orders/${id}/edit`,
  /** A new order prefilled from a sent quotation (the quotation's "Create sales order"). */
  createFromQuotation: (quotationId: string) =>
    `/sales/orders/new?quotationId=${encodeURIComponent(quotationId)}`,
  /** The orders made from one quotation. */
  listForQuotation: (quotationId: string) =>
    `/sales/orders?quotationId=${encodeURIComponent(quotationId)}`,
};

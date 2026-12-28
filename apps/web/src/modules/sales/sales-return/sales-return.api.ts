/**
 * Sales returns: API hooks, list config and page paths (contract `@erp/shared`
 * sales/sales-return.ts; hooks from `createDocumentApi`).
 *
 *   GET    /sales/returns?page&pageSize&q&sort&dir&status&customerId&deliveryChallanId&dateFrom&dateTo → useList
 *   GET    /sales/returns/:id                                                       → useRecord
 *   POST   /sales/returns            (DRAFT)                                        → useCreate
 *   PATCH  /sales/returns/:id        (DRAFT only)                                   → useUpdate
 *   DELETE /sales/returns/:id        (DRAFT only)                                   → useDelete
 *   POST   /sales/returns/:id/post   (number; stock IN)                             → usePost
 *   POST   /sales/returns/:id/cancel (stock back OUT; refused if it was used)       → useCancel
 *   GET    /sales/returns/export?<list filters>                                     → useExport
 *   GET    /sales/delivery-challans/:id/returnable (challan lines left to return)  → useReturnable
 *
 * Posting or cancelling a return changes its challan's returned quantities, what is left to invoice
 * on it (the invoice form's reads sit under `['sales', 'invoice']`) and the stock, so those caches
 * are refreshed too.
 */
import {
  deliveryChallanReturnableSchema,
  salesReturnListQuerySchema,
  salesReturnListResponseSchema,
  salesReturnSchema,
  type SalesReturn,
  type SalesReturnInput,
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

export type SalesReturnRow = z.infer<typeof salesReturnListResponseSchema>['items'][number];
export type DeliveryChallanReturnable = z.infer<typeof deliveryChallanReturnableSchema>;

/** Query key root of the delivery challan screens (`sales/delivery-challan`). */
export const DELIVERY_CHALLAN_KEY = ['sales', 'deliveryChallan'] as const;

const documentApi = createDocumentApi<SalesReturn, SalesReturnRow, SalesReturnInput>({
  path: '/sales/returns',
  key: ['sales', 'return'],
  recordSchema: salesReturnSchema,
  listSchema: salesReturnListResponseSchema,
  exportFileName: 'sales-returns.xlsx',
  related: [[...DELIVERY_CHALLAN_KEY], ['sales', 'invoice'], ['inventory']],
});

/**
 * `GET /sales/delivery-challans/:id/returnable`: the challan's lines with quantity still to return
 * (none unless the challan is POSTED). Always asked afresh (`staleTime` 0): another return may have
 * been posted meanwhile. The key sits under the challan key, so a return or challan post / cancel
 * refreshes it. Also used with `queryClient.query(...)` when the return form picks a challan.
 */
export function returnableQuery(deliveryChallanId: string) {
  return {
    queryKey: [...DELIVERY_CHALLAN_KEY, 'returnable', deliveryChallanId] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get(
        `/sales/delivery-challans/${deliveryChallanId}/returnable`,
        deliveryChallanReturnableSchema,
        { signal },
      ),
    staleTime: 0,
  };
}

export const salesReturnApi = {
  ...documentApi,

  /** The returnable lines of a challan; `null` requests nothing. */
  useReturnable(deliveryChallanId: string | null) {
    return useQuery({
      ...returnableQuery(deliveryChallanId ?? ''),
      enabled: deliveryChallanId !== null,
    });
  },
};

/** Sortable columns and the status filter come from the shared list query schema. */
export const SALES_RETURN_LIST = documentListConfig(salesReturnListQuerySchema);

/** Filters kept in the URL: customer, challan and document date range. */
export const SALES_RETURN_URL_FILTERS = {
  customerId: isUuid,
  deliveryChallanId: isUuid,
  ...DATE_RANGE_FILTERS,
};

export const salesReturnPaths = {
  list: '/sales/returns',
  create: '/sales/returns/new',
  view: (id: string) => `/sales/returns/${id}`,
  edit: (id: string) => `/sales/returns/${id}/edit`,
};

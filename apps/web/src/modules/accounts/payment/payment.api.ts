/**
 * Payments: API hooks, list config and page paths (contract `@erp/shared` accounts/payment.ts;
 * hooks from `createDocumentApi`).
 *
 *   GET    /accounts/payments?page&pageSize&q&sort&dir&status&supplierId&mode&dateFrom&dateTo → useList
 *   GET    /accounts/payments/:id                                    → useRecord
 *   POST   /accounts/payments            (DRAFT)                     → useCreate
 *   PATCH  /accounts/payments/:id        (DRAFT only)                → useUpdate
 *   DELETE /accounts/payments/:id        (DRAFT only)                → useDelete
 *   POST   /accounts/payments/:id/post   (number; bills paid)        → usePost
 *   POST   /accounts/payments/:id/cancel (bills' paid amounts back)  → useCancel
 *   GET    /accounts/payments/export?<list filters>                  → useExport
 *   GET    /accounts/payments/open-items?supplierId&asOf             → useOpenItems
 *
 * Posting or cancelling changes bills' paid amounts and every accounts report, so the purchase
 * bill caches and the whole `['accounts']` prefix are refreshed too.
 */
import {
  payableOpenItemsSchema,
  paymentListQuerySchema,
  paymentListResponseSchema,
  paymentSchema,
  type Payment,
  type PaymentInput,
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

export type PaymentRow = z.infer<typeof paymentListResponseSchema>['items'][number];

export const paymentApi = createDocumentApi<Payment, PaymentRow, PaymentInput>({
  path: '/accounts/payments',
  key: ['accounts', 'payment'],
  recordSchema: paymentSchema,
  listSchema: paymentListResponseSchema,
  exportFileName: 'payments.xlsx',
  related: [['purchase', 'bill'], ACCOUNTS_KEY],
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const PAYMENT_LIST = {
  ...documentListConfig(paymentListQuerySchema),
  filters: {
    status: paymentListQuerySchema.shape.status.unwrap().options,
    mode: paymentListQuerySchema.shape.mode.unwrap().options,
  },
};

/** Filters kept in the URL: supplier and payment date range. */
export const PAYMENT_URL_FILTERS = { supplierId: isUuid, ...DATE_RANGE_FILTERS };

export const paymentPaths = {
  list: '/accounts/payments',
  create: '/accounts/payments/new',
  view: (id: string) => `/accounts/payments/${id}`,
  edit: (id: string) => `/accounts/payments/${id}/edit`,
};

export const openItemsKey = (supplierId: string, asOf: string) =>
  [...paymentApi.keys.all, 'open-items', supplierId, asOf] as const;

/**
 * The supplier's bills and opening balance a payment dated `asOf` can settle (oldest due first),
 * its TDS % and its money on account. Nothing is asked until a supplier and a valid date are set.
 */
export function useOpenItems(supplierId: string, asOf: string, enabled: boolean) {
  const ready = enabled && isUuid(supplierId) && /^\d{4}-\d{2}-\d{2}$/.test(asOf);
  return useQuery({
    queryKey: openItemsKey(supplierId, asOf),
    queryFn: ({ signal }) =>
      api.get('/accounts/payments/open-items', payableOpenItemsSchema, {
        query: { supplierId, asOf },
        signal,
      }),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
}

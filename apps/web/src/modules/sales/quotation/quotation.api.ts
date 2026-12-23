/**
 * Quotations: API hooks, list config, status kinds and page paths (contract `@erp/shared`
 * sales/quotation.ts; hooks from `createDocumentApi`). The pattern every sales document copies.
 *
 *   GET    /sales/quotations?page&pageSize&q&sort&dir&status&customerId&dateFrom&dateTo   → useList
 *   GET    /sales/quotations/:id                                                    → useRecord
 *   POST   /sales/quotations            (DRAFT)                                     → useCreate
 *   PATCH  /sales/quotations/:id        (DRAFT only)                                → useUpdate
 *   DELETE /sales/quotations/:id        (DRAFT only)                                → useDelete
 *   POST   /sales/quotations/:id/post   (number; status SENT)                       → usePost
 *   POST   /sales/quotations/:id/cancel                                             → useCancel
 *   GET    /sales/quotations/export?<list filters>                                  → useExport
 *
 * A quotation never moves stock, so post / cancel refresh only the quotations themselves.
 */
import {
  quotationListQuerySchema,
  quotationListResponseSchema,
  quotationSchema,
  type Quotation,
  type QuotationInput,
} from '@erp/shared';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import type { DocumentStatusKind } from '@/components/document/document-status';

export type QuotationRow = z.infer<typeof quotationListResponseSchema>['items'][number];
export type QuotationStatus = Quotation['status'];

export const quotationApi = createDocumentApi<Quotation, QuotationRow, QuotationInput>({
  path: '/sales/quotations',
  key: ['sales', 'quotation'],
  recordSchema: quotationSchema,
  listSchema: quotationListResponseSchema,
  exportFileName: 'quotations.xlsx',
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const QUOTATION_LIST = documentListConfig(quotationListQuerySchema);

/** Filters kept in the URL: customer and document date range. */
export const QUOTATION_URL_FILTERS = { customerId: isUuid, ...DATE_RANGE_FILTERS };

export const QUOTATION_STATUS_KINDS: Readonly<Record<QuotationStatus, DocumentStatusKind>> = {
  DRAFT: 'draft',
  SENT: 'done',
  CANCELLED: 'cancelled',
};

/** Only a SENT quotation can become a sales order (the API refuses drafts and cancelled ones). */
export function canOrderFrom(status: QuotationStatus): boolean {
  return status === 'SENT';
}

export const quotationPaths = {
  list: '/sales/quotations',
  create: '/sales/quotations/new',
  view: (id: string) => `/sales/quotations/${id}`,
  edit: (id: string) => `/sales/quotations/${id}/edit`,
};

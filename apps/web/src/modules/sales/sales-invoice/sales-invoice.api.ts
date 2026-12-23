/**
 * Sales invoices: API hooks, list config, status kinds and page paths (contract `@erp/shared`
 * sales/sales-invoice.ts; hooks from `createDocumentApi`).
 *
 *   GET    /sales/invoices?page&pageSize&q&sort&dir&status&customerId&dateFrom&dateTo   → useList
 *   GET    /sales/invoices/:id                                                    → useRecord
 *   POST   /sales/invoices            (DRAFT)                                     → useCreate
 *   PATCH  /sales/invoices/:id        (DRAFT only)                                → useUpdate
 *   DELETE /sales/invoices/:id        (DRAFT only)                                → useDelete
 *   POST   /sales/invoices/:id/post   (number; no stock moves)                    → usePost
 *   POST   /sales/invoices/:id/cancel                                             → useCancel
 *   GET    /sales/invoices/export?<list filters>                                  → useExport
 *   GET    /sales/invoices/:id/pdf    (A4 tax invoice)                            → salesInvoicePdfPath
 *
 * The form's challan picker and line prefill: `sales-invoice-billable.ts`. Their cache entries sit
 * under `['sales', 'invoice']`, so a post or cancel (which changes what is left to invoice)
 * refreshes them with the invoices.
 */
import {
  salesInvoiceListQuerySchema,
  salesInvoiceListResponseSchema,
  salesInvoiceSchema,
  type SalesInvoice,
  type SalesInvoiceInput,
} from '@erp/shared';
import type { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';

export type SalesInvoiceRow = z.infer<typeof salesInvoiceListResponseSchema>['items'][number];

export const salesInvoiceApi = createDocumentApi<SalesInvoice, SalesInvoiceRow, SalesInvoiceInput>({
  path: '/sales/invoices',
  key: ['sales', 'invoice'],
  recordSchema: salesInvoiceSchema,
  listSchema: salesInvoiceListResponseSchema,
  exportFileName: 'sales-invoices.xlsx',
  // Already a draft invoice stops its sales order from being edited.
  related: [['sales', 'order']],
  relatedOnSave: true,
});

/** Sortable columns and the status filter come from the shared list query schema. */
export const SALES_INVOICE_LIST = documentListConfig(salesInvoiceListQuerySchema);

/** Filters kept in the URL: customer and document date range. */
export const SALES_INVOICE_URL_FILTERS = { customerId: isUuid, ...DATE_RANGE_FILTERS };

/**
 * Page paths (`/sales/invoices`). Other screens already link here (menu, related documents), so
 * the paths stay as they are. `create` takes an optional challan to start from (`?deliveryChallanId=`).
 */
export const salesInvoicePaths = {
  list: '/sales/invoices',
  create: '/sales/invoices/new',
  createFromChallan: (deliveryChallanId: string) =>
    `/sales/invoices/new?deliveryChallanId=${encodeURIComponent(deliveryChallanId)}`,
  view: (id: string) => `/sales/invoices/${id}`,
  edit: (id: string) => `/sales/invoices/${id}/edit`,
};

/** `GET /sales/invoices/:id/pdf`: the tax invoice as an A4 PDF (`DocumentPdfButton`). */
export function salesInvoicePdfPath(id: string): string {
  return `/sales/invoices/${id}/pdf`;
}

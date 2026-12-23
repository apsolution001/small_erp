/**
 * Quotations: API hooks, list config, status kinds and page paths (contract `@erp/shared`
 * sales/quotation.ts; hooks from `createDocumentApi`). The pattern every sales document copies.
 *
 *   GET    /sales/quotations?page&pageSize&q&sort&dir&status&customerId&leadId&dateFrom&dateTo → useList
 *   GET    /sales/quotations/:id                                                    → useRecord
 *   POST   /sales/quotations            (DRAFT, or SENT without posting)            → useCreate
 *   PATCH  /sales/quotations/:id        (while `editable`)                          → useUpdate
 *   DELETE /sales/quotations/:id        (DRAFT only)                                → useDelete
 *   POST   /sales/quotations/:id/post   (number; status SENT)                       → usePost
 *   POST   /sales/quotations/:id/cancel                                             → useCancel
 *   GET    /sales/quotations/export?<list filters>                                  → useExport
 *
 * A quotation never moves stock. Every write also refreshes the CRM leads: saving may move its
 * lead to the quotation stage, and each write is an event on the lead's timeline.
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
import { leadApi } from '@/modules/crm/lead/lead.api';
import { leadStageKeys } from '@/modules/crm/lead-stage/lead-stage.api';

const PATH = '/sales/quotations';

export type QuotationRow = z.infer<typeof quotationListResponseSchema>['items'][number];
export type QuotationStatus = Quotation['status'];

/**
 * What a quotation write changes on the CRM side: every lead query (record, timeline, lists, board
 * columns, dropdown) and the stage list (its lead counts).
 */
const LEAD_KEYS = [leadApi.keys.all, leadStageKeys.all] as const;

/** Query-key prefix of the sales order form's quotation dropdown (`order-quotation.ts`). */
export const SENT_OPTIONS_KEY = ['sales', 'quotation', 'sent-options'] as const;

export const quotationApi = createDocumentApi<Quotation, QuotationRow, QuotationInput>({
  path: PATH,
  key: ['sales', 'quotation'],
  recordSchema: quotationSchema,
  listSchema: quotationListResponseSchema,
  exportFileName: 'quotations.xlsx',
  // A save may answer a SENT quotation (no separate posting), which the sales order form offers.
  related: [...LEAD_KEYS, SENT_OPTIONS_KEY],
  relatedOnSave: true,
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

/** Why a quotation that is not `editable` can't be edited (`DocumentNotEditable`). */
export function quotationLockedReason(quotation: Pick<Quotation, 'status' | 'salesOrder'>): string {
  if (quotation.status === 'CANCELLED') {
    return 'This quotation is cancelled. Make a new one instead.';
  }
  if (quotation.salesOrder !== null) {
    return 'A sales order already uses this quotation, so it can no longer be changed.';
  }
  return 'This quotation is already sent and can no longer be changed. You can cancel it and make a new one in its place.';
}

/** URL param of the New page naming the CRM lead the quotation is for. */
export const QUOTATION_LEAD_PARAM = 'leadId';

export const quotationPaths = {
  list: '/sales/quotations',
  create: '/sales/quotations/new',
  /** A new quotation prefilled from a lead (the lead's "Create quotation"). */
  createFromLead: (leadId: string) =>
    `/sales/quotations/new?${QUOTATION_LEAD_PARAM}=${encodeURIComponent(leadId)}`,
  view: (id: string) => `/sales/quotations/${id}`,
  edit: (id: string) => `/sales/quotations/${id}/edit`,
};

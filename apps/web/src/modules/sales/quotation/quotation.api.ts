/**
 * Quotations: API hooks, list config, status kinds and page paths (contract `@erp/shared`
 * sales/quotation.ts; hooks from `createDocumentApi`). The pattern every sales document copies.
 *
 *   GET    /sales/quotations?page&pageSize&q&sort&dir&status&customerId&leadId&dateFrom&dateTo → useList
 *   GET    /sales/quotations/:id                                                    → useRecord
 *   POST   /sales/quotations            (DRAFT)                                     → useCreate
 *   PATCH  /sales/quotations/:id        (DRAFT only)                                → useUpdate
 *   DELETE /sales/quotations/:id        (DRAFT only)                                → useDelete
 *   POST   /sales/quotations/:id/post   (number; status SENT)                       → usePost
 *   POST   /sales/quotations/:id/cancel                                             → useCancel
 *   GET    /sales/quotations/export?<list filters>                                  → useExport
 *
 * A quotation never moves stock. Every write also refreshes the CRM leads: saving a draft may move
 * its lead to the quotation stage, and each write is an event on the lead's timeline.
 */
import {
  quotationListQuerySchema,
  quotationListResponseSchema,
  quotationSchema,
  type Quotation,
  type QuotationInput,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { createDocumentApi } from '@/components/document/document-api';
import {
  DATE_RANGE_FILTERS,
  documentListConfig,
  isUuid,
} from '@/components/document/document-list';
import type { DocumentStatusKind } from '@/components/document/document-status';
import { api } from '@/core/api/client';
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

const documentApi = createDocumentApi<Quotation, QuotationRow, QuotationInput>({
  path: PATH,
  key: ['sales', 'quotation'],
  recordSchema: quotationSchema,
  listSchema: quotationListResponseSchema,
  exportFileName: 'quotations.xlsx',
  // Refreshed by post and cancel; create, update and delete below do it themselves.
  related: LEAD_KEYS,
});

function useRefreshLeads() {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of LEAD_KEYS) void queryClient.invalidateQueries({ queryKey });
  };
}

/** After a save: cache the saved quotation, refresh the lists and the leads. */
function useAfterSave() {
  const queryClient = useQueryClient();
  const refreshLeads = useRefreshLeads();
  return (quotation: Quotation) => {
    queryClient.setQueryData(documentApi.keys.detail(quotation.id), quotation);
    void queryClient.invalidateQueries({ queryKey: documentApi.keys.lists });
    refreshLeads();
  };
}

/** The delete answer is not read. */
const ignoredAnswer = z.unknown();

export const quotationApi = {
  ...documentApi,

  useCreate() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: QuotationInput) => api.post(PATH, quotationSchema, input),
      onSuccess: afterSave,
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: QuotationInput) => api.patch(`${PATH}/${id}`, quotationSchema, input),
      onSuccess: afterSave,
    });
  },

  /** Deletes a DRAFT. The caller navigates away (the record is gone). */
  useDelete(id: string) {
    const queryClient = useQueryClient();
    const refreshLeads = useRefreshLeads();
    return useMutation({
      mutationFn: () => api.delete(`${PATH}/${id}`, ignoredAnswer),
      onSuccess: async () => {
        refreshLeads();
        // Marked stale without a refetch: the page still shows it until it navigates away.
        await queryClient.invalidateQueries({
          queryKey: documentApi.keys.detail(id),
          refetchType: 'none',
        });
        await queryClient.invalidateQueries({ queryKey: documentApi.keys.lists });
      },
    });
  },
};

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

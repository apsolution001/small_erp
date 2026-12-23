/**
 * CRM → Leads: API hooks, list config, labels and page paths (contract `crm/crm.ts`).
 *
 *   GET   /crm/leads?page&pageSize&q&sort&dir&status&source&assignedToId   list     → useList
 *   GET   /crm/leads/options?q&include                                     dropdown → options
 *   GET   /crm/leads/:id                                                   one      → useRecord
 *   POST  /crm/leads                                                       create   → useCreate
 *   PATCH /crm/leads/:id                                                   edit     → useUpdate
 *   POST  /crm/leads/:id/convert   (body = customer input) → { lead, customer }    → useConvert
 *   GET   /crm/leads/export?<list filters>                                 Excel    → useExport
 *
 * Leads have no active state, so this is not a `createMasterApi` master; the hooks follow the same
 * shape. One lead (GET /:id, create, update) comes with its other contact persons
 * (`leadDetailSchema`). Saving a lead also refreshes follow-ups (they show the lead's name) and
 * CRM → Contact Persons (its people); converting refreshes the customer lists and dropdowns too.
 */
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  convertLeadResponseSchema,
  leadListQuerySchema,
  leadDetailSchema,
  leadListResponseSchema,
  leadSourceSchema,
  leadStatusSchema,
  type LeadDetail,
  type LeadInput,
  type LeadSource,
  type LeadStatus,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CONTACT_PERSONS_QUERY_KEY } from '@/components/contact-persons/contact-persons-keys';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { createOptionsSource } from '@/core/options/options';
import { customerApi } from '@/modules/masters/customer/customer.api';
import type { CustomerRequest } from '@/modules/masters/customer/customer.api';
import { followUpApi } from '../follow-up/follow-up.api';

const PATH = '/crm/leads';

const keys = {
  all: ['crm', 'lead'] as const,
  lists: ['crm', 'lead', 'list'] as const,
  list: (query: ListQueryParams) => ['crm', 'lead', 'list', query] as const,
  detail: (id: string) => ['crm', 'lead', 'detail', id] as const,
  options: ['crm', 'lead', 'options'] as const,
};

/**
 * The body of a create / edit (PATCH sends the full input): what the user typed. Validation is the
 * backend's (`leadInputSchema`), so a source not yet chosen travels as `''`.
 */
export type LeadRequest = Omit<LeadInput, 'source' | 'status'> & { source: string; status: string };

/** `POST /crm/leads/:id/convert` takes the customer form's body (`convertLeadInputSchema`). */
export type ConvertLeadRequest = CustomerRequest;

/** After a lead changes: refresh lead lists and dropdowns, follow-ups (lead name), its people. */
function useAfterLeadChange() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: keys.lists });
    void queryClient.invalidateQueries({ queryKey: keys.options });
    void queryClient.invalidateQueries({ queryKey: followUpApi.keys.all });
    void queryClient.invalidateQueries({ queryKey: CONTACT_PERSONS_QUERY_KEY });
  };
}

/** After a save: cache the saved lead (with its people), then refresh what shows it. */
function useAfterLeadSave() {
  const queryClient = useQueryClient();
  const afterChange = useAfterLeadChange();
  return (lead: LeadDetail) => {
    queryClient.setQueryData(keys.detail(lead.id), lead);
    afterChange();
  };
}

export const leadApi = {
  keys,

  /** Combobox source for follow-ups and opportunities (`GET /crm/leads/options`). */
  options: createOptionsSource(PATH, keys.options),

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, leadListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One lead; pass `null` (malformed URL id) to request nothing. */
  useRecord(id: string | null) {
    return useQuery({
      queryKey: keys.detail(id ?? ''),
      queryFn: ({ signal }) => api.get(`${PATH}/${id ?? ''}`, leadDetailSchema, { signal }),
      enabled: id !== null,
    });
  },

  useCreate() {
    const afterSave = useAfterLeadSave();
    return useMutation({
      mutationFn: (input: LeadRequest) => api.post(PATH, leadDetailSchema, input),
      onSuccess: afterSave,
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterLeadSave();
    return useMutation({
      mutationFn: (input: LeadRequest) => api.patch(`${PATH}/${id}`, leadDetailSchema, input),
      onSuccess: afterSave,
    });
  },

  /**
   * Creates the customer and marks the lead CONVERTED (one transaction on the server); the lead's
   * people move to the customer. The customer (with its people) goes into the cache; the lead is
   * answered without its people, so its cached record is refetched instead. Customer lists and
   * dropdowns are refreshed.
   */
  useConvert(id: string) {
    const afterLeadChange = useAfterLeadChange();
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: (input: ConvertLeadRequest) =>
        api.post(`${PATH}/${id}/convert`, convertLeadResponseSchema, input),
      onSuccess: ({ lead, customer }) => {
        void queryClient.invalidateQueries({ queryKey: keys.detail(lead.id) });
        afterLeadChange();
        queryClient.setQueryData(customerApi.keys.detail(customer.id), customer);
        void queryClient.invalidateQueries({ queryKey: customerApi.keys.lists });
        void queryClient.invalidateQueries({ queryKey: customerApi.keys.options });
      },
    });
  },

  /** Downloads the Excel file of the current filters (the list query without paging). */
  useExport() {
    return useMutation({
      mutationFn: async (query: ListQueryParams) => {
        saveFile(await api.download(`${PATH}/export`, 'leads.xlsx', { query }));
      },
    });
  },
};

type LeadSort = NonNullable<ReturnType<typeof leadListQuerySchema.parse>['sort']>;

/**
 * Sortable columns and the fixed-value filters (status, source) come from the shared contract, so
 * they match the API. The assignee filter is a URL filter (`work-list.ts`).
 */
export const LEAD_LIST: ListConfig<LeadSort> = {
  sortable: leadListQuerySchema.shape.sort.unwrap().options,
  filters: { status: leadStatusSchema.options, source: leadSourceSchema.options },
};

export function leadSourceLabel(source: LeadSource): string {
  return LEAD_SOURCES[source];
}

export function leadStatusLabel(status: LeadStatus): string {
  return LEAD_STATUSES[status];
}

export const leadPaths = {
  list: '/crm/leads',
  create: '/crm/leads/new',
  view: (id: string) => `/crm/leads/${id}`,
  edit: (id: string) => `/crm/leads/${id}/edit`,
  convert: (id: string) => `/crm/leads/${id}/convert`,
};

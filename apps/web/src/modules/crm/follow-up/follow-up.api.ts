/**
 * CRM → Activities (calls, meetings, emails, WhatsApp, visits; named "follow-ups" in code and the
 * API): API hooks, list config, labels and page paths (contract `crm/crm.ts`).
 *
 *   GET   /crm/follow-ups?page&pageSize&q&sort&dir&status&type&assignedToId&leadId&customerId
 *         &dueFrom&dueTo                                     list    → useList
 *   GET   /crm/follow-ups/:id                                one     → useRecord
 *   POST  /crm/follow-ups                                    create  → useCreate
 *   PATCH /crm/follow-ups/:id                                edit    → useUpdate (full input)
 *   GET   /crm/follow-ups/export?<list filters>              Excel   → useExport
 *
 * Activities have no active state, so this is not a `createMasterApi` master; the hooks follow the
 * same shape. Every save answers with the saved activity, which goes straight into the cache.
 */
import {
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_TYPES,
  followUpListQuerySchema,
  followUpListResponseSchema,
  followUpSchema,
  followUpStatusSchema,
  followUpTypeSchema,
  type FollowUp,
  type FollowUpInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';

const PATH = '/crm/follow-ups';

const keys = {
  all: ['crm', 'followUp'] as const,
  lists: ['crm', 'followUp', 'list'] as const,
  list: (query: ListQueryParams) => ['crm', 'followUp', 'list', query] as const,
  detail: (id: string) => ['crm', 'followUp', 'detail', id] as const,
};

/**
 * The body of a create / edit (PATCH sends the full input): what the user typed. Validation is the
 * backend's (`followUpInputSchema`), so a type, status, due time or assignee not yet chosen
 * travels as `''`.
 */
export type FollowUpRequest = Omit<FollowUpInput, 'type' | 'status' | 'dueAt' | 'assignedToId'> & {
  type: string;
  status: string;
  dueAt: string;
  assignedToId: string;
};

function useAfterSave() {
  const queryClient = useQueryClient();
  return (followUp: FollowUp) => {
    queryClient.setQueryData(keys.detail(followUp.id), followUp);
    void queryClient.invalidateQueries({ queryKey: keys.lists });
  };
}

export const followUpApi = {
  keys,

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, followUpListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One follow-up; pass `null` (malformed URL id) to request nothing. */
  useRecord(id: string | null) {
    return useQuery({
      queryKey: keys.detail(id ?? ''),
      queryFn: ({ signal }) => api.get(`${PATH}/${id ?? ''}`, followUpSchema, { signal }),
      enabled: id !== null,
    });
  },

  useCreate() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: FollowUpRequest) => api.post(PATH, followUpSchema, input),
      onSuccess: afterSave,
    });
  },

  /** Edit and "Mark done" (the full input with status DONE). */
  useUpdate(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: FollowUpRequest) => api.patch(`${PATH}/${id}`, followUpSchema, input),
      onSuccess: afterSave,
    });
  },

  /** Downloads the Excel file of the current filters (the list query without paging). */
  useExport() {
    return useMutation({
      mutationFn: async (query: ListQueryParams) => {
        saveFile(await api.download(`${PATH}/export`, 'activities.xlsx', { query }));
      },
    });
  },
};

type FollowUpSort = NonNullable<ReturnType<typeof followUpListQuerySchema.parse>['sort']>;

/**
 * Sortable columns and the fixed-value filters (status, type) come from the shared list query
 * schema, so they match the API. Id and date filters are URL filters (`../lead/work-list.ts`).
 */
export const FOLLOW_UP_LIST: ListConfig<FollowUpSort> = {
  sortable: followUpListQuerySchema.shape.sort.unwrap().options,
  filters: { status: followUpStatusSchema.options, type: followUpTypeSchema.options },
};

export function followUpTypeLabel(type: keyof typeof FOLLOW_UP_TYPES): string {
  return FOLLOW_UP_TYPES[type];
}

export function followUpStatusLabel(status: keyof typeof FOLLOW_UP_STATUSES): string {
  return FOLLOW_UP_STATUSES[status];
}

export const followUpPaths = {
  list: '/crm/activities',
  /** The create page, optionally with the lead or customer chosen (`?leadId=` / `?customerId=`). */
  create: (party?: { leadId: string } | { customerId: string }) => {
    if (party === undefined) return '/crm/activities/new';
    const params =
      'leadId' in party
        ? new URLSearchParams({ leadId: party.leadId })
        : new URLSearchParams({ customerId: party.customerId });
    return `/crm/activities/new?${params.toString()}`;
  },
  view: (id: string) => `/crm/activities/${id}`,
  edit: (id: string) => `/crm/activities/${id}/edit`,
};

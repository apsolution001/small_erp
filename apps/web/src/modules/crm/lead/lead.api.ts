/**
 * CRM → Leads: API hooks, list config, labels and page paths (contract `crm/crm.ts`). A lead is
 * ONE deal (owner, 2026-12-23: leads and opportunities merged, Odoo style) with a title, value,
 * close date and one of the company's stages (`../lead-stage/lead-stage.api.ts`).
 *
 *   GET   /crm/leads?page&pageSize&q&sort&dir&stageId&stageKind&source&assignedToId   list → useList
 *   GET   /crm/leads?stageId=X&assignedToId&page&pageSize=50     board column            → useBoardColumn
 *   GET   /crm/leads/options?q&include                           dropdown                → options
 *   GET   /crm/leads/:id                                         one                     → useRecord
 *   POST  /crm/leads                                             create                  → useCreate
 *   PATCH /crm/leads/:id                                         edit                    → useUpdate
 *   PATCH /crm/leads/:id/stage   { stageId }                     move a card             → useMoveStage
 *   POST  /crm/leads/:id/convert   (body = customer input) → { lead, customer }         → useConvert
 *   GET   /crm/leads/export?<list filters>                       Excel                   → useExport
 *
 * Leads have no active state, so this is not a `createMasterApi` master; the hooks follow the same
 * shape. One lead (GET /:id, create, update) comes with its other contact persons
 * (`leadDetailSchema`). Saving a lead also refreshes follow-ups (they show the lead's name), CRM →
 * Contact Persons (its people) and the stage list (its lead counts); converting refreshes the
 * customer lists and dropdowns too.
 */
import {
  LEAD_SOURCES,
  convertLeadResponseSchema,
  leadDetailSchema,
  leadListQuerySchema,
  leadListResponseSchema,
  leadSchema,
  leadSourceSchema,
  leadStageKindSchema,
  type Lead,
  type LeadDetail,
  type LeadInput,
  type LeadSource,
} from '@erp/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { CONTACT_PERSONS_QUERY_KEY } from '@/components/contact-persons/contact-persons-keys';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { createOptionsSource } from '@/core/options/options';
import { customerApi } from '@/modules/masters/customer/customer.api';
import type { CustomerRequest } from '@/modules/masters/customer/customer.api';
import { followUpApi } from '../follow-up/follow-up.api';
import { leadStageKeys } from '../lead-stage/lead-stage.api';

const PATH = '/crm/leads';

/** Cards loaded per board column request (the list default; "Show more" loads the next page). */
export const BOARD_PAGE_SIZE = 50;

const keys = {
  all: ['crm', 'lead'] as const,
  lists: ['crm', 'lead', 'list'] as const,
  list: (query: ListQueryParams) => ['crm', 'lead', 'list', query] as const,
  board: ['crm', 'lead', 'board'] as const,
  boardStage: (stageId: string) => ['crm', 'lead', 'board', stageId] as const,
  boardColumn: (stageId: string, assignedToId: string | null) =>
    ['crm', 'lead', 'board', stageId, { assignedToId }] as const,
  detail: (id: string) => ['crm', 'lead', 'detail', id] as const,
  options: ['crm', 'lead', 'options'] as const,
};

/**
 * The body of a create / edit (PATCH sends the full input): what the user typed. Validation is the
 * backend's (`leadInputSchema`), so a source not yet chosen travels as `''`.
 */
export type LeadRequest = Omit<LeadInput, 'source'> & { source: string };

/** `POST /crm/leads/:id/convert` takes the customer form's body (`convertLeadInputSchema`). */
export type ConvertLeadRequest = CustomerRequest;

/** One board column request: one stage, the assignee filter, one page of cards. */
export function boardColumnQuery(
  stageId: string,
  assignedToId: string | null,
  page: number,
): ListQueryParams {
  return {
    stageId,
    ...(assignedToId === null ? {} : { assignedToId }),
    page,
    pageSize: BOARD_PAGE_SIZE,
  };
}

/**
 * After a lead changes: refresh lead lists, board columns and dropdowns, follow-ups (lead name),
 * its people and the stage list (lead counts per stage).
 */
function useAfterLeadChange() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: keys.lists });
    void queryClient.invalidateQueries({ queryKey: keys.board });
    void queryClient.invalidateQueries({ queryKey: keys.options });
    void queryClient.invalidateQueries({ queryKey: followUpApi.keys.all });
    void queryClient.invalidateQueries({ queryKey: CONTACT_PERSONS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: leadStageKeys.all });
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

export interface MoveStageVariables {
  readonly id: string;
  readonly stageId: string;
}

export const leadApi = {
  keys,

  /** Combobox source of follow-ups and quotations (`GET /crm/leads/options`). */
  options: createOptionsSource(PATH, keys.options),

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, leadListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One board column: the first 50 leads of a stage, then 50 more per `fetchNextPage()`. */
  useBoardColumn(stageId: string, assignedToId: string | null) {
    return useInfiniteQuery({
      queryKey: keys.boardColumn(stageId, assignedToId),
      queryFn: ({ pageParam, signal }) =>
        api.get(PATH, leadListResponseSchema, {
          query: boardColumnQuery(stageId, assignedToId, pageParam),
          signal,
        }),
      initialPageParam: 1,
      getNextPageParam: (last, pages) => {
        const loaded = pages.reduce((count, page) => count + page.items.length, 0);
        return loaded < last.total && last.items.length > 0 ? last.page + 1 : undefined;
      },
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
   * Moves a lead to another active stage (board card or View page). The answer is the lead
   * without its people, so it is merged into the cached record; its timeline (under the record's
   * key) gets the new stage event; lists, board columns and stage counts are refreshed.
   */
  useMoveStage() {
    const queryClient = useQueryClient();
    const afterChange = useAfterLeadChange();
    return useMutation({
      mutationFn: ({ id, stageId }: MoveStageVariables) =>
        api.patch(`${PATH}/${id}/stage`, leadSchema, { stageId }),
      onSuccess: (lead: Lead) => {
        queryClient.setQueryData<LeadDetail>(keys.detail(lead.id), (cached) =>
          cached === undefined ? cached : { ...cached, ...lead },
        );
        void queryClient.invalidateQueries({ queryKey: [...keys.detail(lead.id), 'timeline'] });
        afterChange();
      },
    });
  },

  /**
   * Creates the customer and links it to the lead (one transaction on the server; the stage does
   * not change); the lead's people move to the customer. The customer (with its people) goes into
   * the cache; the lead is answered without its people, so its cached record is refetched instead.
   * Customer lists and dropdowns are refreshed.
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
 * Sortable columns and the fixed-value filters (stage kind, source) come from the shared contract,
 * so they match the API. The stage and assignee filters are URL filters (`work-list.ts`): their
 * values are ids.
 */
export const LEAD_LIST: ListConfig<LeadSort> = {
  sortable: leadListQuerySchema.shape.sort.unwrap().options,
  filters: { stageKind: leadStageKindSchema.options, source: leadSourceSchema.options },
};

export function leadSourceLabel(source: LeadSource): string {
  return LEAD_SOURCES[source];
}

/** What a lead is called on cards, page titles and links: its title, else the person's name. */
export function leadDisplayName(lead: Pick<Lead, 'title' | 'personName'>): string {
  return lead.title ?? lead.personName;
}

/**
 * The line under a lead's name (board card, View page): the person when the title names the deal,
 * then the company (typed, else the customer's name); `null` when there is neither.
 */
export function leadSubtitle(
  lead: Pick<Lead, 'title' | 'personName' | 'companyName' | 'customer'>,
): string | null {
  const company = lead.companyName ?? lead.customer?.name ?? null;
  const parts = [lead.title === null ? null : lead.personName, company];
  const text = parts.filter((part): part is string => part !== null).join(' · ');
  return text === '' ? null : text;
}

/** URL param of the assignee filter (`?assignedToId=<uuid>`), shared by the list and the board. */
export const ASSIGNEE_PARAM = 'assignedToId';

/** A path with the assignee filter kept (switching List ⇄ Board keeps who is filtered). */
function withAssignee(path: string, assignedToId: string | null): string {
  return assignedToId === null
    ? path
    : `${path}?${new URLSearchParams({ [ASSIGNEE_PARAM]: assignedToId }).toString()}`;
}

/** URL param of the convert page naming what comes after the customer is created. */
const CONVERT_NEXT_PARAM = 'next';
const NEXT_QUOTATION = 'quotation';

/** True for `/crm/leads/:id/convert?next=quotation`; any other value is ignored. */
export function isQuotationNext(params: URLSearchParams): boolean {
  return params.get(CONVERT_NEXT_PARAM) === NEXT_QUOTATION;
}

export const leadPaths = {
  list: '/crm/leads',
  board: '/crm/leads/board',
  listFor: (assignedToId: string | null) => withAssignee('/crm/leads', assignedToId),
  boardFor: (assignedToId: string | null) => withAssignee('/crm/leads/board', assignedToId),
  create: '/crm/leads/new',
  view: (id: string) => `/crm/leads/${id}`,
  edit: (id: string) => `/crm/leads/${id}/edit`,
  convert: (id: string) => `/crm/leads/${id}/convert`,
  /** Converting as the first step of a quotation: the new quotation opens after it. */
  convertForQuotation: (id: string) =>
    `/crm/leads/${id}/convert?${CONVERT_NEXT_PARAM}=${NEXT_QUOTATION}`,
};

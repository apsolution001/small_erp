/**
 * CRM Opportunities (pipeline): API hooks, list config, the owner filter and page paths (contract
 * `crm/crm.ts`). Opportunities are work records with a stage, not active / inactive masters, so
 * this is not a `createMasterApi` master; the hooks follow the same shape:
 *
 *   GET   /crm/opportunities?page&pageSize&q&sort&dir&stage&ownerId   list          → useList
 *   GET   /crm/opportunities?stage=X&ownerId&page&pageSize=50          board column  → useBoardColumn
 *   GET   /crm/opportunities/:id                                      one           → useRecord
 *   POST  /crm/opportunities | PATCH /crm/opportunities/:id           save          → useCreate / useUpdate
 *   PATCH /crm/opportunities/:id/stage  { stage }                     move a card   → useMoveStage
 *   GET   /crm/opportunities/export?…                                 Excel         → useExport
 *   GET   /settings/users/options?q&include                           owner dropdown → userOptions
 *   GET   /crm/leads/options?q&include                                lead dropdown  → leadOptions
 *   GET   /crm/opportunities/options?q&include                        opportunity dropdown (quotation) → options
 *
 * Every save answers with the saved opportunity, which goes straight into the cache (its View page
 * shows it without another request); lists and the board columns it may appear in are refreshed.
 */
import {
  opportunityListQuerySchema,
  opportunityListResponseSchema,
  opportunitySchema,
  opportunityStageSchema,
  type Opportunity,
  type OpportunityInput,
  type OpportunityStage,
} from '@erp/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { ListConfig, ListQueryParams, ListState } from '@/components/data-table/list-state';
import { toListQuery } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { createOptionsSource } from '@/core/options/options';
import { parseRecordId } from '@/core/page/record-id';

const PATH = '/crm/opportunities';

/** Cards loaded per board column request (the list default; "Show more" loads the next page). */
export const BOARD_PAGE_SIZE = 50;

const keys = {
  all: ['crm', 'opportunity'] as const,
  lists: ['crm', 'opportunity', 'list'] as const,
  list: (query: ListQueryParams) => ['crm', 'opportunity', 'list', query] as const,
  board: ['crm', 'opportunity', 'board'] as const,
  boardStage: (stage: OpportunityStage) => ['crm', 'opportunity', 'board', stage] as const,
  boardColumn: (stage: OpportunityStage, ownerId: string | null) =>
    ['crm', 'opportunity', 'board', stage, { ownerId }] as const,
  detail: (id: string) => ['crm', 'opportunity', 'detail', id] as const,
};

/**
 * The create / edit body (PATCH sends the full input): what the user typed. Amounts travel as
 * text, a date not chosen as `''`; the backend validates.
 */
export type OpportunityRequest = OpportunityInput;

/** One board column request. */
export function boardColumnQuery(
  stage: OpportunityStage,
  ownerId: string | null,
  page: number,
): ListQueryParams {
  return { stage, ownerId: ownerId ?? undefined, page, pageSize: BOARD_PAGE_SIZE };
}

/**
 * After a save: cache the saved opportunity, refresh the lists. `stages` are the board columns to
 * refresh (the one a card left and the one it joined); `null` refreshes the whole board (an edit
 * may have changed the stage, owner, value or date of any card).
 */
function useAfterSave() {
  const queryClient = useQueryClient();
  return (saved: Opportunity, stages: readonly OpportunityStage[] | null) => {
    queryClient.setQueryData(keys.detail(saved.id), saved);
    void queryClient.invalidateQueries({ queryKey: keys.lists });
    if (stages === null) {
      void queryClient.invalidateQueries({ queryKey: keys.board });
      return;
    }
    for (const stage of new Set(stages)) {
      void queryClient.invalidateQueries({ queryKey: keys.boardStage(stage) });
    }
  };
}

export interface MoveStageVariables {
  readonly id: string;
  /** The stage the card is in now (its column is refreshed too). */
  readonly from: OpportunityStage;
  readonly stage: OpportunityStage;
}

export const opportunityApi = {
  keys,

  /** Owner dropdown and filter: the company's active users (plus the saved one). */
  userOptions: createOptionsSource('/settings/users', ['settings', 'user', 'options']),
  /** Lead dropdown of the form. */
  leadOptions: createOptionsSource('/crm/leads', ['crm', 'lead', 'options']),
  /** Opportunity dropdown of other screens (a quotation's optional link); under this cache key. */
  options: createOptionsSource('/crm/opportunities', ['crm', 'opportunity', 'options']),

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, opportunityListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One board column: the first 50 cards of a stage, then 50 more per `fetchNextPage()`. */
  useBoardColumn(stage: OpportunityStage, ownerId: string | null) {
    return useInfiniteQuery({
      queryKey: keys.boardColumn(stage, ownerId),
      queryFn: ({ pageParam, signal }) =>
        api.get(PATH, opportunityListResponseSchema, {
          query: boardColumnQuery(stage, ownerId, pageParam),
          signal,
        }),
      initialPageParam: 1,
      getNextPageParam: (last, pages) => {
        const loaded = pages.reduce((count, page) => count + page.items.length, 0);
        return loaded < last.total && last.items.length > 0 ? last.page + 1 : undefined;
      },
    });
  },

  /** One opportunity; pass `null` (malformed URL id) to request nothing. */
  useRecord(id: string | null) {
    return useQuery({
      queryKey: keys.detail(id ?? ''),
      queryFn: ({ signal }) => api.get(`${PATH}/${id ?? ''}`, opportunitySchema, { signal }),
      enabled: id !== null,
    });
  },

  useCreate() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: OpportunityRequest) => api.post(PATH, opportunitySchema, input),
      onSuccess: (saved) => {
        afterSave(saved, [saved.stage]);
      },
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: OpportunityRequest) =>
        api.patch(`${PATH}/${id}`, opportunitySchema, input),
      onSuccess: (saved) => {
        afterSave(saved, null);
      },
    });
  },

  /** Moves a card to another stage, then refreshes the column it left and the one it joined. */
  useMoveStage() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: ({ id, stage }: MoveStageVariables) =>
        api.patch(`${PATH}/${id}/stage`, opportunitySchema, { stage }),
      onSuccess: (saved, { from }) => {
        afterSave(saved, [from, saved.stage]);
      },
    });
  },

  /** Downloads the Excel file of the current filters (`opportunityListQuery(…, { paging: false })`). */
  useExport() {
    return useMutation({
      mutationFn: async (query: ListQueryParams) => {
        saveFile(await api.download(`${PATH}/export`, 'opportunities.xlsx', { query }));
      },
    });
  },
};

type OpportunitySort = NonNullable<ReturnType<typeof opportunityListQuerySchema.parse>['sort']>;

/** Sortable columns and the stage filter come from the shared schemas, so they match the API. */
export const OPPORTUNITY_LIST: ListConfig<OpportunitySort> = {
  sortable: opportunityListQuerySchema.shape.sort.unwrap().options,
  filters: { stage: opportunityStageSchema.options },
};

/** URL param of the owner filter (`?ownerId=<uuid>`), shared by the list and the board. */
export const OWNER_PARAM = 'ownerId';

/** The owner id of the URL when it is a valid id, else `null` (a hand-edited URL is ignored). */
export function readOwnerParam(params: URLSearchParams): string | null {
  return parseRecordId(params.get(OWNER_PARAM) ?? undefined);
}

/** Sets (or clears, `null`) the owner filter. Other params are kept; the page goes back to 1. */
export function withOwnerParam(params: URLSearchParams, ownerId: string | null): URLSearchParams {
  const next = new URLSearchParams(params);
  if (ownerId === null) next.delete(OWNER_PARAM);
  else next.set(OWNER_PARAM, ownerId);
  next.delete('page');
  return next;
}

/**
 * The API query of the list (or, without paging, of the export): the URL list state plus the
 * owner filter. Opportunities have no active / inactive state, so the shared list state's
 * `status` is never sent (`opportunityListQuerySchema` has none).
 */
export function opportunityListQuery(
  state: ListState,
  ownerId: string | null,
  options: { paging?: boolean } = {},
): ListQueryParams {
  const query = toListQuery(state, options);
  delete query.status;
  return ownerId === null ? query : { ...query, ownerId };
}

/** A path with the owner filter kept (switching List ⇄ Board keeps who is filtered). */
function withOwner(path: string, ownerId: string | null): string {
  return ownerId === null
    ? path
    : `${path}?${new URLSearchParams({ [OWNER_PARAM]: ownerId }).toString()}`;
}

export const opportunityPaths = {
  list: '/crm/opportunities',
  board: '/crm/opportunities/board',
  listFor: (ownerId: string | null) => withOwner('/crm/opportunities', ownerId),
  boardFor: (ownerId: string | null) => withOwner('/crm/opportunities/board', ownerId),
  create: '/crm/opportunities/new',
  view: (id: string) => `/crm/opportunities/${id}`,
  edit: (id: string) => `/crm/opportunities/${id}/edit`,
};

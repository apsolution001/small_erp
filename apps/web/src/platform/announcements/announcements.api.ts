/**
 * Announcements of the master admin (C1 + C2, owner approval 2026-12-16): typed calls, list
 * config, page paths, query hooks and mutations. Contract: `@erp/shared`
 * platform/platform-announcements.ts.
 *
 *   GET  /platform/announcements?page&pageSize&q&sort&dir&type&status
 *   POST /platform/announcements                 create
 *   GET  /platform/announcements/:id             detail (with the chosen organizations)
 *   PUT  /platform/announcements/:id             edit
 *   DELETE /platform/announcements/:id           delete a scheduled one (204)
 *   POST /platform/announcements/:id/end         end now
 *
 * Every change refreshes all platform data (`refreshPlatformData`), like every other platform
 * change. Runs inside the platform's own QueryClient (PlatformRoot).
 */
import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import type { ListConfig } from '@/components/data-table/list-state';
import { api, type ApiClient } from '@/core/api/client';
import { PLATFORM_HOME } from '../platform-paths';
import { platformSessionQueryHash } from '../auth/platform-session';
import { refreshPlatformData } from '../platform-queries';
import type { PlatformListQuery } from '../platform.api';
import {
  announcementStatusSchema,
  announcementTypeSchema,
  PLATFORM_ANNOUNCEMENT_ROUTES,
  platformAnnouncementListQuerySchema,
  platformAnnouncementListResponseSchema,
  platformAnnouncementSchema,
  type AnnouncementInput,
} from '@erp/shared';

/** Browser paths of the announcements screens (under `/platform`). */
export const ANNOUNCEMENT_PATHS = {
  list: `${PLATFORM_HOME}/announcements`,
  create: `${PLATFORM_HOME}/announcements/new`,
  detail: (id: string) => `${PLATFORM_HOME}/announcements/${encodeURIComponent(id)}`,
} as const;

type AnnouncementSort = NonNullable<
  ReturnType<typeof platformAnnouncementListQuerySchema.parse>['sort']
>;

/** Sortable columns from the shared query; `type` and `status` filters from the fixed lists. */
export const ANNOUNCEMENT_LIST: ListConfig<AnnouncementSort> = {
  sortable: platformAnnouncementListQuerySchema.shape.sort.unwrap().options,
  filters: {
    type: announcementTypeSchema.options,
    status: announcementStatusSchema.options,
  },
};

/** Query keys (exported for the screen tests, which fill the cache). */
export const announcementKeys = {
  list: (query: PlatformListQuery) => ['platform', 'announcements', 'list', query] as const,
  detail: (id: string) => ['platform', 'announcements', 'detail', id] as const,
};

const detailPath = (id: string) =>
  PLATFORM_ANNOUNCEMENT_ROUTES.detail.replace(':id', encodeURIComponent(id));
const endPath = (id: string) =>
  PLATFORM_ANNOUNCEMENT_ROUTES.end.replace(':id', encodeURIComponent(id));

export function createAnnouncementApi(client: ApiClient = api) {
  return {
    list: (query: PlatformListQuery, signal?: AbortSignal) =>
      client.get(PLATFORM_ANNOUNCEMENT_ROUTES.list, platformAnnouncementListResponseSchema, {
        query,
        signal,
      }),
    detail: (id: string, signal?: AbortSignal) =>
      client.get(detailPath(id), platformAnnouncementSchema, { signal }),
    create: (body: AnnouncementInput) =>
      client.post(PLATFORM_ANNOUNCEMENT_ROUTES.list, platformAnnouncementSchema, body),
    update: (id: string, body: AnnouncementInput) =>
      client.put(detailPath(id), platformAnnouncementSchema, body),
    end: (id: string) => client.post(endPath(id), platformAnnouncementSchema),
    /** 204: nothing to read back. */
    remove: (id: string) => client.delete(detailPath(id), z.unknown()),
  };
}

export const announcementApi = createAnnouncementApi();

export function useAnnouncements(query: PlatformListQuery) {
  return useQuery({
    queryKey: announcementKeys.list(query),
    queryFn: ({ signal }) => announcementApi.list(query, signal),
    placeholderData: keepPreviousData,
  });
}

export function useAnnouncement(id: string | null) {
  return useQuery({
    queryKey: announcementKeys.detail(id ?? ''),
    queryFn: ({ signal }) => announcementApi.detail(id ?? '', signal),
    enabled: id !== null,
  });
}

/** A change that refreshes every platform screen when it succeeds. */
function useAnnouncementMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => refreshPlatformData(queryClient) });
}

export function useCreateAnnouncement() {
  return useAnnouncementMutation((body: AnnouncementInput) => announcementApi.create(body));
}

export function useUpdateAnnouncement(id: string) {
  return useAnnouncementMutation((body: AnnouncementInput) => announcementApi.update(id, body));
}

export function useEndAnnouncement(id: string) {
  return useAnnouncementMutation(() => announcementApi.end(id));
}

/**
 * Deletes a SCHEDULED announcement. The caller navigates to the list afterwards. Its own detail is
 * only marked stale (no refetch while the page still shows it, which would answer "not found");
 * every other platform query refreshes as after any change.
 */
export function useDeleteAnnouncement(id: string) {
  const queryClient = useQueryClient();
  const detailHash = hashKey(announcementKeys.detail(id));
  return useMutation({
    mutationFn: () => announcementApi.remove(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: announcementKeys.detail(id),
        exact: true,
        refetchType: 'none',
      });
      await queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryHash !== platformSessionQueryHash && query.queryHash !== detailHash,
      });
    },
  });
}

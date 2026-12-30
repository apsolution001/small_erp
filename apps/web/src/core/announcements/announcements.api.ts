/**
 * The signed-in user's announcements (C1 banners, C2 What's new). Contract: `@erp/shared`
 * platform/platform-announcements.ts.
 *
 *   GET  /me/announcements               active, not closed by this user, newest first
 *   POST /me/announcements/:id/dismiss   close for this user only (204)
 *   GET  /me/announcements/whats-new     started Update announcements, paged
 *
 * The organization is always the session's (the API never takes one from the browser). Keys are
 * under `['me', …]`, so the session sync drops them when the user or company changes.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { isApiError } from '../api/api-error';
import { api, type ApiClient } from '../api/client';
import {
  ME_ANNOUNCEMENT_ROUTES,
  myActiveAnnouncementsSchema,
  whatsNewListResponseSchema,
  type MyActiveAnnouncements,
} from '@erp/shared';

export const WHATS_NEW_PATH = '/whats-new';

/**
 * Banners are read when the app loads and every 3 minutes, not on each page change. This also keeps
 * a user with the app open on screen "online" for the Cipherverse team, so it must stay at least a
 * minute (the write limit of the last activity) under `ONLINE_WINDOW_MINUTES`.
 */
export const ANNOUNCEMENT_REFRESH_MS = 3 * 60 * 1000;

export const myAnnouncementKeys = {
  active: ['me', 'announcements', 'active'] as const,
  whatsNew: (paging: WhatsNewPaging) => ['me', 'announcements', 'whats-new', paging] as const,
};

export interface WhatsNewPaging {
  page: number;
  pageSize: number;
}

export function createMyAnnouncementApi(client: ApiClient = api) {
  return {
    active: (signal?: AbortSignal) =>
      client.get(ME_ANNOUNCEMENT_ROUTES.active, myActiveAnnouncementsSchema, { signal }),
    dismiss: (id: string) =>
      client.post(
        ME_ANNOUNCEMENT_ROUTES.dismiss.replace(':id', encodeURIComponent(id)),
        z.undefined(),
      ),
    whatsNew: (paging: WhatsNewPaging, signal?: AbortSignal) =>
      client.get(ME_ANNOUNCEMENT_ROUTES.whatsNew, whatsNewListResponseSchema, {
        query: { ...paging },
        signal,
      }),
  };
}

export const myAnnouncementApi = createMyAnnouncementApi();

/** The banners to show: refreshed on load and every 3 minutes (also in a tab left open). */
export function useActiveAnnouncements() {
  return useQuery({
    queryKey: myAnnouncementKeys.active,
    queryFn: ({ signal }) => myAnnouncementApi.active(signal),
    staleTime: ANNOUNCEMENT_REFRESH_MS,
    refetchInterval: ANNOUNCEMENT_REFRESH_MS,
    refetchOnWindowFocus: false,
  });
}

/** The banners without `id` (pure). */
export function withoutAnnouncement(
  data: MyActiveAnnouncements | undefined,
  id: string,
): MyActiveAnnouncements | undefined {
  return data === undefined ? undefined : { items: data.items.filter((item) => item.id !== id) };
}

/**
 * Closes one banner (one hook per banner, so each shows its own refusal). Once the API stored it,
 * the banner is taken out of the cached list: no refetch needed. A banner the API no longer knows
 * for this user (404: ended and removed meanwhile) is taken out too.
 */
export function useDismissAnnouncement(id: string) {
  const queryClient = useQueryClient();
  const remove = () => {
    queryClient.setQueryData<MyActiveAnnouncements>(myAnnouncementKeys.active, (data) =>
      withoutAnnouncement(data, id),
    );
  };
  return useMutation({
    mutationFn: () => myAnnouncementApi.dismiss(id),
    onSuccess: remove,
    onError: (error) => {
      if (isApiError(error) && error.code === 'not_found') remove();
    },
  });
}

export function useWhatsNew(paging: WhatsNewPaging) {
  return useQuery({
    queryKey: myAnnouncementKeys.whatsNew(paging),
    queryFn: ({ signal }) => myAnnouncementApi.whatsNew(paging, signal),
    placeholderData: keepPreviousData,
  });
}

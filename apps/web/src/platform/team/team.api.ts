/**
 * The Cipherverse team (contract `platform/platform-team.ts`): list config, query and mutations.
 * Every change refreshes all platform data, like every other platform change.
 */
import {
  issuedPasswordSchema,
  PLATFORM_TEAM_ROUTES,
  teamMemberListQuerySchema,
  teamMemberListResponseSchema,
  type TeamMemberInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import type { UserAccessAction } from '../components/UserAccessMenu';
import { refreshPlatformData } from '../platform-queries';

type TeamSort = NonNullable<ReturnType<typeof teamMemberListQuerySchema.parse>['sort']>;

export const TEAM_LIST: ListConfig<TeamSort> = {
  sortable: teamMemberListQuerySchema.shape.sort.unwrap().options,
};

const noContent = z.undefined();

const pathOf = (route: UserAccessAction | 'resetPassword', id: string) =>
  PLATFORM_TEAM_ROUTES[route].replace(':id', encodeURIComponent(id));

export function useTeam(query: ListQueryParams) {
  return useQuery({
    queryKey: ['platform', 'team', query] as const,
    queryFn: ({ signal }) =>
      api.get(PLATFORM_TEAM_ROUTES.list, teamMemberListResponseSchema, { query, signal }),
    placeholderData: keepPreviousData,
  });
}

/** The new password lives only in this mutation's state while the page shows it. */
export function useAddTeamMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TeamMemberInput) =>
      api.post(PLATFORM_TEAM_ROUTES.create, issuedPasswordSchema, body),
    gcTime: 0,
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

export function useTeamMemberAction(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: UserAccessAction) => api.post(pathOf(action, id), noContent),
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

/** The new password lives only in this mutation's state: gone with the next action or page. */
export function useResetTeamMemberPassword(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(pathOf('resetPassword', id), issuedPasswordSchema),
    gcTime: 0,
    onSuccess: () => refreshPlatformData(queryClient),
  });
}

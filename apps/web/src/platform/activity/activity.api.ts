/**
 * Team activity log (contract `platform/platform-activity.ts`): list config, URL filters, query
 * hook and the team member picker's source.
 */
import {
  OPTIONS_LIMIT,
  PLATFORM_ACTIVITY_ROUTE,
  PLATFORM_TEAM_ROUTES,
  platformActivityListResponseSchema,
  platformActivityTypeSchema,
  teamMemberListResponseSchema,
} from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { isIsoDate, isUuid } from '@/components/document/document-list';
import { api } from '@/core/api/client';
import type { OptionsSource } from '@/core/options/options';

export const ACTIVITY_LIST: ListConfig<never> = {
  sortable: [],
  filters: { type: platformActivityTypeSchema.options },
};

export const ACTIVITY_URL_FILTERS = {
  from: isIsoDate,
  to: isIsoDate,
  memberId: isUuid,
  companyId: isUuid,
} as const;

export function useActivity(query: ListQueryParams) {
  return useQuery({
    queryKey: ['platform', 'activity', query] as const,
    queryFn: ({ signal }) =>
      api.get(PLATFORM_ACTIVITY_ROUTE, platformActivityListResponseSchema, { query, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Team members, deactivated ones too: what they did stays in the log. */
export const teamMemberOptionsSource: OptionsSource = {
  key: ['platform', 'team', 'options'],
  fetch: async ({ q, include }, signal) => {
    const find = (search?: string) =>
      api.get(PLATFORM_TEAM_ROUTES.list, teamMemberListResponseSchema, {
        query: { q: search, status: 'all', sort: 'name', page: 1, pageSize: OPTIONS_LIMIT },
        signal,
      });
    const page = await find(q);
    const members = [...page.items];
    // The chosen member may not match the search text; the whole team fits in one page.
    if (include !== undefined && !members.some((member) => member.id === include)) {
      members.unshift(...(await find()).items.filter((member) => member.id === include));
    }
    return {
      items: members.map(({ id, name, isActive }) => ({ id, code: null, name, isActive })),
      truncated: page.total > page.items.length,
    };
  },
};

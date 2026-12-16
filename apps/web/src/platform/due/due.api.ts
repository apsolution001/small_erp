/**
 * Organizations that need money soon (trial or free period ending, period ending, in grace):
 * list + hook.
 */
import { dueStatusSchema, platformDueListQuerySchema } from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { platformApi, type PlatformListQuery } from '../platform.api';
import { platformKeys } from '../platform-queries';

type DueSort = NonNullable<ReturnType<typeof platformDueListQuerySchema.parse>['sort']>;

/** Labels of the due list's statuses (`dueStatusSchema`: expired and suspended are never listed). */
export const DUE_STATUSES = {
  trial: 'Trial ending',
  free: 'Free ending',
  active: 'Renewal due',
  grace: 'Payment due',
} as const satisfies Record<(typeof dueStatusSchema.options)[number], string>;

export const DUE_LIST: ListConfig<DueSort> = {
  sortable: platformDueListQuerySchema.shape.sort.unwrap().options,
  filters: {
    status: dueStatusSchema.options,
  },
};

export function usePlatformDue(query: PlatformListQuery) {
  return useQuery({
    queryKey: platformKeys.due(query),
    queryFn: ({ signal }) => platformApi.due(query, signal),
    placeholderData: keepPreviousData,
  });
}

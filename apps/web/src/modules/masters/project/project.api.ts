/**
 * Projects: API hooks, list config and filters, page paths (contract `masters/projects.ts`).
 * Projects have the master shape (code, active / inactive, export), so they use
 * `createMasterApi`:
 *
 *   GET   /projects?page&pageSize&q&sort&dir&status&projectStatus&customerId&ownerId&overdue
 *                                                     list      → useList
 *   GET   /projects/next-code                         suggested code → useProjectNextCode
 *   GET   /projects/:id                               one       → useRecord
 *   POST  /projects | PATCH /projects/:id             save      → useCreate / useUpdate
 *   POST  /projects/:id/deactivate | activate         status    → useSetActive
 *   GET   /projects/export?…                          Excel     → useExport
 *   GET   /settings/users/options?q&include           owner / assignee dropdown → userOptions
 *
 * The tasks of a project are in `project-task.api.ts`.
 */
import {
  nextCodeResponseSchema,
  projectListQuerySchema,
  projectListResponseSchema,
  projectSchema,
  projectStatusSchema,
  type Project,
  type ProjectInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import {
  toListQuery,
  type ListConfig,
  type ListQueryParams,
  type ListState,
} from '@/components/data-table/list-state';
import { isUuid, type UrlFilterValues } from '@/components/document/document-list';
import { api } from '@/core/api/client';
import { createOptionsSource } from '@/core/options/options';
import { createMasterApi } from '../master-api';

const PATH = '/projects';

export const projectApi = createMasterApi<Project, ProjectInput>({
  path: PATH,
  key: ['projects', 'project'],
  recordSchema: projectSchema,
  listSchema: projectListResponseSchema,
  exportFileName: 'projects.xlsx',
});

/**
 * Users of the company for the Owner / Assignee comboboxes and the owner filter
 * (`GET /settings/users/options`, any signed-in user). Under the users screens' key prefix, so
 * refreshing that prefix refreshes this list too.
 */
export const userOptions = createOptionsSource('/settings/users', ['settings', 'user', 'options']);

/** Query key of the suggested next code (`GET /projects/next-code`). */
export const projectNextCodeKey = [...projectApi.keys.all, 'next-code'] as const;

/**
 * The suggested code for a new project. Always fetched fresh and dropped as soon as the New page
 * closes (`staleTime` / `gcTime` 0): a cached suggestion would repeat a code already taken. The
 * server re-checks uniqueness on save either way.
 */
export function useProjectNextCode() {
  return useQuery({
    queryKey: projectNextCodeKey,
    queryFn: ({ signal }) => api.get(`${PATH}/next-code`, nextCodeResponseSchema, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

type ProjectSort = NonNullable<ReturnType<typeof projectListQuerySchema.parse>['sort']>;

/**
 * Sortable columns and the fixed-value filters come from the shared list query schema, so they
 * match the API. `status` stays the master Active / Inactive filter of the list state; the
 * project's own lifecycle status is the `projectStatus` filter.
 */
export const PROJECT_LIST: ListConfig<ProjectSort> = {
  sortable: projectListQuerySchema.shape.sort.unwrap().options,
  filters: {
    projectStatus: projectStatusSchema.options,
    overdue: [projectListQuerySchema.shape.overdue.unwrap().value],
  },
};

/** Filters whose values cannot be listed up front (`?customerId=<uuid>&ownerId=<uuid>`). */
export const PROJECT_URL_FILTERS = { customerId: isUuid, ownerId: isUuid } as const;
export type ProjectUrlFilter = keyof typeof PROJECT_URL_FILTERS;

/** The list (or, without paging, export) query: the list state plus the URL filters. */
export function projectListQuery(
  state: ListState,
  urlFilters: UrlFilterValues<ProjectUrlFilter>,
  options: { paging?: boolean } = {},
): ListQueryParams {
  return { ...toListQuery(state, options), ...urlFilters };
}

export const projectPaths = {
  list: PATH,
  create: `${PATH}/new`,
  view: (id: string) => `${PATH}/${id}`,
  edit: (id: string) => `${PATH}/${id}/edit`,
};

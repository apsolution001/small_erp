/**
 * Settings → Roles: API hooks, list config and page paths.
 *
 *   GET   /settings/roles?page&pageSize&q&sort&dir&status   list       → useList
 *   GET   /settings/roles/options?q&include                 dropdown   → options (user form)
 *   GET   /settings/roles/:id                               one        → useRecord
 *   POST  /settings/roles                                   create     → useCreate
 *   PATCH /settings/roles/:id                               edit       → useUpdate
 *   POST  /settings/roles/:id/deactivate | activate         status     → useSetActive
 *
 * Same shape as a master (`modules/masters/master-api.ts`) minus Excel export, which roles don't
 * have. Saving or (de)activating refreshes the role lists and the role dropdown, and caches the
 * saved role so its View page shows it without another request.
 */
import {
  roleListQuerySchema,
  roleListResponseSchema,
  roleSchema,
  type Role,
  type RoleInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createOptionsSource } from '@/core/options/options';

const PATH = '/settings/roles';

const keys = {
  all: ['settings', 'roles'] as const,
  lists: ['settings', 'roles', 'list'] as const,
  list: (query: ListQueryParams) => ['settings', 'roles', 'list', query] as const,
  detail: (id: string) => ['settings', 'roles', 'detail', id] as const,
  options: ['settings', 'roles', 'options'] as const,
};

/** After a save: refresh lists and the role dropdown, cache the saved role. */
function useAfterSave() {
  const queryClient = useQueryClient();
  return (role: Role) => {
    queryClient.setQueryData(keys.detail(role.id), role);
    void queryClient.invalidateQueries({ queryKey: keys.lists });
    void queryClient.invalidateQueries({ queryKey: keys.options });
  };
}

export const roleApi = {
  keys,
  /** Combobox source of the role dropdown (user form). */
  options: createOptionsSource(PATH, keys.options),

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, roleListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One role; pass `null` (malformed URL id) to request nothing. */
  useRecord(id: string | null) {
    return useQuery({
      queryKey: keys.detail(id ?? ''),
      queryFn: ({ signal }) => api.get(`${PATH}/${id ?? ''}`, roleSchema, { signal }),
      enabled: id !== null,
    });
  },

  useCreate() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: RoleInput) => api.post(PATH, roleSchema, input),
      onSuccess: afterSave,
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: RoleInput) => api.patch(`${PATH}/${id}`, roleSchema, input),
      onSuccess: afterSave,
    });
  },

  /** `mutateAsync(false)` deactivates, `mutateAsync(true)` activates. */
  useSetActive(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (active: boolean) =>
        api.post(`${PATH}/${id}/${active ? 'activate' : 'deactivate'}`, roleSchema),
      onSuccess: afterSave,
    });
  },
};

type RoleSort = NonNullable<ReturnType<typeof roleListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const ROLE_LIST: ListConfig<RoleSort> = {
  sortable: roleListQuerySchema.shape.sort.unwrap().options,
};

export const rolePaths = {
  list: '/settings/roles',
  create: '/settings/roles/new',
  view: (id: string) => `/settings/roles/${id}`,
  edit: (id: string) => `/settings/roles/${id}/edit`,
};

/**
 * Settings → Users: API hooks, list config and page paths (contract `settings/users-roles.ts`).
 *
 *   GET   /settings/users?page&pageSize&q&sort&dir&status   list            → useList
 *   GET   /settings/users/:id                               one             → useRecord
 *   POST  /settings/users                                   create          → useCreate
 *   PATCH /settings/users/:id                               name/mobile/role → useUpdate
 *   POST  /settings/users/:id/reset-password                temporary pwd   → useResetPassword
 *   POST  /settings/users/:id/logout                        end sessions    → useLogOut
 *   POST  /settings/users/:id/deactivate | activate         status          → useSetActive
 *   GET   /settings/roles/options?q&include                 role dropdown   → roleOptions
 *
 * Users have no Excel export and no options endpoint, so this is not a `createMasterApi` master; the
 * hooks follow the same shape. Every action answers with the saved user, which goes straight into
 * the cache (the View page shows it without another request); user lists and the roles screens
 * (role user counts) are refreshed.
 */
import {
  companyUserSchema,
  userListQuerySchema,
  userListResponseSchema,
  type CompanyUser,
  type CreateUserInput,
  type ResetUserPasswordInput,
  type UpdateUserInput,
} from '@erp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createOptionsSource } from '@/core/options/options';

const PATH = '/settings/users';

/**
 * Query-key prefix of the Roles screens. Saving a user changes a role's user count, so it is
 * refreshed; the role dropdown below lives under it (`[...ROLE_KEY, 'options']`, the
 * `createMasterApi` convention).
 */
const ROLE_KEY = ['settings', 'role'] as const;

const keys = {
  all: ['settings', 'user'] as const,
  lists: ['settings', 'user', 'list'] as const,
  list: (query: ListQueryParams) => ['settings', 'user', 'list', query] as const,
  detail: (id: string) => ['settings', 'user', 'detail', id] as const,
};

/** After any change: cache the saved user, refresh user lists and the roles screens. */
function useAfterSave() {
  const queryClient = useQueryClient();
  return (user: CompanyUser) => {
    queryClient.setQueryData(keys.detail(user.id), user);
    void queryClient.invalidateQueries({ queryKey: keys.lists });
    void queryClient.invalidateQueries({ queryKey: ROLE_KEY });
  };
}

export const usersApi = {
  keys,

  /** Active roles of the company (plus the saved one), for the user form's role combobox. */
  roleOptions: createOptionsSource('/settings/roles', [...ROLE_KEY, 'options']),

  /** One page of the list; the previous page stays visible while the next one loads. */
  useList(query: ListQueryParams) {
    return useQuery({
      queryKey: keys.list(query),
      queryFn: ({ signal }) => api.get(PATH, userListResponseSchema, { query, signal }),
      placeholderData: keepPreviousData,
    });
  },

  /** One user; pass `null` (malformed URL id) to request nothing. */
  useRecord(id: string | null) {
    return useQuery({
      queryKey: keys.detail(id ?? ''),
      queryFn: ({ signal }) => api.get(`${PATH}/${id ?? ''}`, companyUserSchema, { signal }),
      enabled: id !== null,
    });
  },

  useCreate() {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: CreateUserInput) => api.post(PATH, companyUserSchema, input),
      onSuccess: afterSave,
    });
  },

  useUpdate(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: UpdateUserInput) => api.patch(`${PATH}/${id}`, companyUserSchema, input),
      onSuccess: afterSave,
    });
  },

  /** Sets a temporary password; the user must change it and every session of theirs ends. */
  useResetPassword(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (input: ResetUserPasswordInput) =>
        api.post(`${PATH}/${id}/reset-password`, companyUserSchema, input),
      onSuccess: afterSave,
    });
  },

  /** "Log out everywhere": ends every session of the user. */
  useLogOut(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: () => api.post(`${PATH}/${id}/logout`, companyUserSchema),
      onSuccess: afterSave,
    });
  },

  /** `mutateAsync(false)` deactivates (and ends their sessions), `mutateAsync(true)` activates. */
  useSetActive(id: string) {
    const afterSave = useAfterSave();
    return useMutation({
      mutationFn: (active: boolean) =>
        api.post(`${PATH}/${id}/${active ? 'activate' : 'deactivate'}`, companyUserSchema),
      onSuccess: afterSave,
    });
  },
};

type UserSort = NonNullable<ReturnType<typeof userListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const USER_LIST: ListConfig<UserSort> = {
  sortable: userListQuerySchema.shape.sort.unwrap().options,
};

export const userPaths = {
  list: '/settings/users',
  create: '/settings/users/new',
  view: (id: string) => `/settings/users/${id}`,
  edit: (id: string) => `/settings/users/${id}/edit`,
};

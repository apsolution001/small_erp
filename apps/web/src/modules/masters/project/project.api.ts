/**
 * Projects: API hooks, list config and page paths. Projects have an auto-suggested,
 * editable code and can reference a customer and owner user.
 */
import {
  projectListQuerySchema,
  projectListResponseSchema,
  projectSchema,
  nextCodeResponseSchema,
  type Project,
  type ProjectInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createOptionsSource } from '@/core/options/options';
import { createMasterApi } from '../master-api';

const PROJECTS_PATH = '/masters/projects';

const masterApi = createMasterApi<Project, ProjectInput>({
  path: PROJECTS_PATH,
  key: ['masters', 'project'],
  recordSchema: projectSchema,
  listSchema: projectListResponseSchema,
  exportFileName: 'projects.csv',
});

const nextCodeKey = [...masterApi.keys.all, 'next-code'] as const;

export const projectApi = {
  ...masterApi,
  keys: { ...masterApi.keys, nextCode: nextCodeKey },

  useNextCode() {
    return useQuery({
      queryKey: nextCodeKey,
      queryFn: ({ signal }) =>
        api.get(`${PROJECTS_PATH}/next-code`, nextCodeResponseSchema, { signal }),
      staleTime: 0,
      gcTime: 0,
    });
  },

  customerOptions: createOptionsSource('/masters/customers', [
    'masters',
    'customer',
    'options',
  ]),

  ownerOptions: createOptionsSource('/settings/users', [
    'settings',
    'user',
    'options',
  ]),
};

type ProjectSort = NonNullable<ReturnType<typeof projectListQuerySchema.parse>['sort']>;

export const PROJECT_LIST: ListConfig<ProjectSort> = {
  sortable: projectListQuerySchema.shape.sort.unwrap().options,
};

export const projectPaths = {
  list: '/masters/projects',
  create: '/masters/projects/new',
  view: (id: string) => `/masters/projects/${id}`,
  edit: (id: string) => `/masters/projects/${id}/edit`,
};

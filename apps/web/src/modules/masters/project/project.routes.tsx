import { lazy } from 'react';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions';
import { projectPaths } from './project.api';

const ProjectListPage = lazy(() =>
  import('./ProjectListPage').then((m) => ({ default: m.ProjectListPage })),
);
const ProjectCreatePage = lazy(() =>
  import('./ProjectFormPage').then((m) => ({ default: m.ProjectCreatePage })),
);
const ProjectEditPage = lazy(() =>
  import('./ProjectFormPage').then((m) => ({ default: m.ProjectEditPage })),
);
const ProjectViewPage = lazy(() =>
  import('./ProjectViewPage').then((m) => ({ default: m.ProjectViewPage })),
);

export const projectRoutes: RouteObject = {
  path: 'projects',
  children: [
    {
      index: true,
      element: (
        <RequirePermission permission="masters.project.view">
          <ProjectListPage />
        </RequirePermission>
      ),
      handle: { breadcrumb: 'Projects', title: 'Projects' },
    },
    {
      path: 'new',
      element: (
        <RequirePermission permission="masters.project.create">
          <ProjectCreatePage />
        </RequirePermission>
      ),
      handle: { breadcrumb: 'New project', title: 'New project' },
    },
    {
      path: ':id',
      element: <ProjectViewPage />,
      handle: { breadcrumb: 'Project', title: 'Project details' },
    },
    {
      path: ':id/edit',
      element: (
        <RequirePermission permission="masters.project.edit">
          <ProjectEditPage />
        </RequirePermission>
      ),
      handle: { breadcrumb: 'Edit', title: 'Edit project' },
    },
  ],
};

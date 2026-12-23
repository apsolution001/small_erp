/**
 * Smoke test of the Project screens without a browser (same style as the other screen tests):
 * pages rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { PermissionKey, Project, ProjectTask, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { projectApi, projectListQuery, projectNextCodeKey, userOptions } from './project.api';
import { projectTaskKeys } from './project-task.api';
import { ProjectCreatePage, ProjectEditPage } from './ProjectFormPage';
import { ProjectListPage } from './ProjectListPage';
import { ProjectViewPage } from './ProjectViewPage';

const ME = { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' };
const CUSTOMER = { id: '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d', code: 'CUS-0001', name: 'Acme' };

const PROJECT: Project = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'PRJ-0001',
  name: 'Warehouse fit-out',
  customer: CUSTOMER,
  startDate: '2026-11-01',
  targetEndDate: '2026-12-05',
  actualEndDate: null,
  status: 'ACTIVE',
  owner: ME,
  value: '150000.00',
  description: 'Racks and lighting',
  taskCount: 3,
  doneTaskCount: 1,
  percentComplete: 33,
  isOverdue: true,
  isActive: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
};
const PLAIN: Project = {
  ...PROJECT,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  code: 'PRJ-0002',
  name: 'Office move',
  customer: null,
  status: 'PLANNED',
  targetEndDate: null,
  taskCount: 0,
  doneTaskCount: 0,
  percentComplete: 0,
  isOverdue: false,
};
const TASKS: ProjectTask[] = [
  {
    id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
    projectId: PROJECT.id,
    title: 'Order racks',
    assignee: ME,
    dueDate: '2026-11-20',
    status: 'OPEN',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  },
  {
    id: '6a2e4b3c-9d5f-4e70-b2c3-d4e5f6071829',
    projectId: PROJECT.id,
    title: 'Survey site',
    assignee: null,
    dueDate: null,
    status: 'DONE',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  },
];

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: { ...ME, email: 'ravi@shop.com', mobile: null, mustChangePassword: false },
    company: {
      id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: isAdmin ? 'Admin' : 'Staff',
      isAdmin,
    },
    permissions,
  };
}

function render(
  url: string,
  user: SessionResponse,
  routes: RouteObject[],
  fill?: (client: QueryClient) => void,
) {
  const queryClient = new QueryClient();
  fill?.(queryClient);
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={user}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  return html.replaceAll('<!-- -->', '');
}

const withMeOption = (client: QueryClient) => {
  client.setQueryData([...userOptions.key, optionsQuery('', ME.id)], {
    items: [{ id: ME.id, code: null, name: ME.name, isActive: true }],
    truncated: false,
  });
};

describe('Project list page', () => {
  const routes: RouteObject[] = [{ path: '/projects', element: <ProjectListPage /> }];
  const withList = (client: QueryClient) => {
    client.setQueryData(projectApi.keys.list(projectListQuery(defaultListState(), {})), {
      items: [PROJECT, PLAIN],
      total: 2,
      page: 1,
      pageSize: 50,
    });
  };

  it('renders the columns and every filter: active, status, customer, owner, overdue', () => {
    const html = render('/projects', session([], true), routes, withList);
    expect(html).toContain('PRJ-0001');
    expect(html).toContain('Warehouse fit-out');
    expect(html).toContain('Acme');
    expect(html).toContain('Active');
    expect(html).toContain('Overdue');
    expect(html).toContain('05 Dec 2026');
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('33% (1 of 3 tasks)');
    expect(html).toContain('No tasks');
    expect(html).toContain('2 records');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('aria-label="Project status"');
    expect(html).toContain('All customers');
    expect(html).toContain('All owners');
    expect(html).toContain('aria-label="Overdue"');
    expect(html).toContain('New project');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export from a view-only user', () => {
    const html = render('/projects', session(['projects.project.view']), routes, withList);
    expect(html).toContain('Warehouse fit-out');
    expect(html).not.toContain('New project');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Project view page', () => {
  const routes: RouteObject[] = [{ path: '/projects/:id', element: <ProjectViewPage /> }];
  const withRecord = (client: QueryClient) => {
    client.setQueryData(projectApi.keys.detail(PROJECT.id), PROJECT);
    client.setQueryData(projectTaskKeys.list(PROJECT.id), { items: TASKS });
  };

  it('shows the fields, progress and tasks with add / edit / delete / tick for an editor', () => {
    const html = render(
      `/projects/${PROJECT.id}`,
      session([
        'projects.project.view',
        'projects.project.edit',
        'projects.project.deactivate',
        'masters.customer.view',
      ]),
      routes,
      withRecord,
    );
    expect(html).toContain('Warehouse fit-out');
    expect(html).toContain(`href="/masters/customers/${CUSTOMER.id}"`);
    expect(html).toContain('Overdue');
    expect(html).toContain('33% (1 of 3 tasks)');
    expect(html).toContain('150000.00');
    expect(html).toContain('Racks and lighting');
    expect(html).toContain('Order racks');
    expect(html).toContain('20 Nov 2026');
    expect(html).toContain('Survey site');
    expect(html).toContain('Add task');
    expect(html).toContain('aria-label="Edit Order racks"');
    expect(html).toContain('Delete');
    expect(html).toContain('aria-label="Order racks done"');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/projects/${PROJECT.id}/edit"`);
  });

  it('is read-only for a view-only user (Staff)', () => {
    const html = render(
      `/projects/${PROJECT.id}`,
      session(['projects.project.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('CUS-0001 — Acme');
    expect(html).toContain('Order racks');
    expect(html).not.toContain('Add task');
    expect(html).not.toContain('aria-label="Edit Order racks"');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
    // The Done boxes are shown but disabled.
    expect(html).toMatch(
      /aria-label="Order racks done"[^>]*disabled|disabled[^>]*aria-label="Order racks done"/,
    );
  });

  it('shows "No tasks yet." for a project without tasks', () => {
    const html = render(`/projects/${PLAIN.id}`, session([], true), routes, (client) => {
      client.setQueryData(projectApi.keys.detail(PLAIN.id), PLAIN);
      client.setQueryData(projectTaskKeys.list(PLAIN.id), { items: [] });
    });
    expect(html).toContain('No tasks yet.');
  });

  it('shows "not found" for a malformed id', () => {
    const html = render('/projects/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Project form page', () => {
  it('opens New with the suggested code, owned by me', () => {
    const routes: RouteObject[] = [{ path: '/projects/new', element: <ProjectCreatePage /> }];
    const html = render('/projects/new', session([], true), routes, (client) => {
      client.setQueryData(projectNextCodeKey, { code: 'PRJ-0003' });
      withMeOption(client);
    });
    expect(html).toContain('New project');
    for (const id of [
      'code',
      'name',
      'customerId',
      'status',
      'ownerId',
      'startDate',
      'targetEndDate',
      'actualEndDate',
      'value',
      'description',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('value="PRJ-0003"');
    expect(html).toContain('Suggested automatically; you can change it.');
    // Radix Select does not render its chosen label on the server; Planned is checked in project-form.test.ts.
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('href="/projects"');
  });

  it('opens Edit with the saved values', () => {
    const routes: RouteObject[] = [{ path: '/projects/:id/edit', element: <ProjectEditPage /> }];
    const html = render(`/projects/${PROJECT.id}/edit`, session([], true), routes, (client) => {
      client.setQueryData(projectApi.keys.detail(PROJECT.id), PROJECT);
      withMeOption(client);
    });
    expect(html).toContain('Edit PRJ-0001');
    expect(html).toContain('value="Warehouse fit-out"');
    expect(html).toContain('value="2026-11-01"');
    expect(html).toContain('value="2026-12-05"');
    expect(html).toContain('value="150000.00"');
    expect(html).toContain(`href="/projects/${PROJECT.id}"`);
  });
});

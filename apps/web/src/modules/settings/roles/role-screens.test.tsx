/**
 * Smoke test of the Roles screens without a browser (same approach as the UOM screens): pages are
 * rendered to HTML with react-dom/server, the query cache pre-filled with the server's answers.
 */
import { ALL_PERMISSIONS, type PermissionKey, type Role, type SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { RoleCreatePage, RoleEditPage } from './RoleFormPage';
import { RoleListPage } from './RoleListPage';
import { roleApi } from './roles.api';
import { RoleViewPage } from './RoleViewPage';

const ADMIN: Role = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  name: 'Admin',
  isAdmin: true,
  isDefault: true,
  isActive: true,
  permissions: [...ALL_PERMISSIONS],
  userCount: 1,
};
const STOREKEEPER: Role = {
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  name: 'Storekeeper',
  isAdmin: false,
  isDefault: false,
  isActive: false,
  permissions: ['masters.item.view', 'masters.item.create'],
  userCount: 0,
};

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: {
      id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword: false,
    },
    company: {
      id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: isAdmin ? 'Admin' : 'Manager',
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

const count = (html: string, text: string) => html.split(text).length - 1;
const withRecord = (role: Role) => (client: QueryClient) => {
  client.setQueryData(roleApi.keys.detail(role.id), role);
};

describe('roles list page', () => {
  const routes: RouteObject[] = [{ path: '/settings/roles', element: <RoleListPage /> }];
  const withList = (client: QueryClient) => {
    client.setQueryData(roleApi.keys.list(toListQuery(defaultListState())), {
      items: [ADMIN, STOREKEEPER],
      total: 2,
      page: 1,
      pageSize: 50,
    });
  };

  it('shows name, users, the default badge and status, with New role', () => {
    const html = render('/settings/roles', session([], true), routes, withList);
    expect(html).toContain('Admin');
    expect(html).toContain('Storekeeper');
    expect(html).toContain('>Default<');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New role');
  });

  it('hides New role without the create permission', () => {
    const html = render('/settings/roles', session(['settings.roles.view']), routes, withList);
    expect(html).toContain('Storekeeper');
    expect(html).not.toContain('New role');
  });
});

describe('role view page', () => {
  const routes: RouteObject[] = [{ path: '/settings/roles/:id', element: <RoleViewPage /> }];

  it('shows the ticked permissions read-only, with Edit and Activate when allowed', () => {
    const html = render(
      `/settings/roles/${STOREKEEPER.id}`,
      session(['settings.roles.view', 'settings.roles.edit', 'settings.roles.deactivate']),
      routes,
      withRecord(STOREKEEPER),
    );
    expect(html).toContain('Storekeeper');
    expect(html).toContain('Activate');
    expect(html).toContain(`href="/settings/roles/${STOREKEEPER.id}/edit"`);
    expect(html).toContain('Masters');
    expect(html).toContain('Payment terms');
    expect(count(html, 'aria-checked="true"')).toBe(2);
    expect(html).toContain('aria-label="Items: Create"');
    expect(html).not.toContain('All screens');
    expect(html).not.toContain('Admin always has every permission.');
  });

  it('shows neither action to a view-only user', () => {
    const html = render(
      `/settings/roles/${STOREKEEPER.id}`,
      session(['settings.roles.view']),
      routes,
      withRecord(STOREKEEPER),
    );
    expect(html).not.toContain('Activate');
    expect(html).not.toContain('/edit');
  });

  it('shows the Admin role fully ticked with its note, and no Edit or Deactivate', () => {
    const html = render(
      `/settings/roles/${ADMIN.id}`,
      session([], true),
      routes,
      withRecord({ ...ADMIN, permissions: [] }),
    );
    expect(html).toContain('Admin always has every permission.');
    expect(count(html, 'aria-checked="true"')).toBe(ALL_PERMISSIONS.length);
    expect(html).not.toContain('Deactivate</button>');
    expect(html).not.toContain('/edit');
  });
});

describe('role form page', () => {
  it('renders the create form with the editable grid, its toggles and the hint', () => {
    const routes: RouteObject[] = [{ path: '/settings/roles/new', element: <RoleCreatePage /> }];
    const html = render('/settings/roles/new', session([], true), routes);
    expect(html).toContain('New role');
    expect(html).toContain('id="name"');
    expect(html).toContain('Ticking any action also ticks View.');
    expect(html).toContain('All screens');
    expect(html).toContain('aria-label="Export on all screens"');
    expect(html).toContain('aria-label="Roles: all actions"');
    expect(html).not.toContain('aria-label="Roles: Export"');
    expect(count(html, 'aria-checked="true"')).toBe(0);
    expect(html).toContain('Save');
    expect(html).toContain('href="/settings/roles"');
  });

  it('starts the edit form from the role values', () => {
    const routes: RouteObject[] = [{ path: '/settings/roles/:id/edit', element: <RoleEditPage /> }];
    const html = render(
      `/settings/roles/${STOREKEEPER.id}/edit`,
      session([], true),
      routes,
      withRecord(STOREKEEPER),
    );
    expect(html).toContain('Edit Storekeeper');
    expect(html).toContain('value="Storekeeper"');
    expect(count(html, 'aria-checked="true"')).toBe(2);
  });

  it('refuses to edit the Admin role and says why', () => {
    const routes: RouteObject[] = [{ path: '/settings/roles/:id/edit', element: <RoleEditPage /> }];
    const html = render(
      `/settings/roles/${ADMIN.id}/edit`,
      session([], true),
      routes,
      withRecord(ADMIN),
    );
    expect(html).toContain('Admin always has every permission.');
    expect(html).not.toContain('id="name"');
    expect(html).toContain(`href="/settings/roles/${ADMIN.id}"`);
  });
});

/**
 * Smoke test of the Users screens without a browser (same approach as the UOM screens): pages are
 * rendered to HTML with react-dom/server, with the query cache pre-filled. It proves the columns,
 * the permission-gated actions and the "not on your own account" rule render as intended.
 */
import type { CompanyUser, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { UserCreatePage, UserEditPage } from './UserFormPage';
import { UserListPage } from './UserListPage';
import { UserViewPage } from './UserViewPage';
import { usersApi } from './users.api';

const ME_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';

const ASHA: CompanyUser = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  name: 'Asha Patel',
  email: 'asha@shop.com',
  mobile: '9876543210',
  role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Staff' },
  isActive: true,
  mustChangePassword: true,
  createdAt: '2026-12-09T10:00:00.000Z',
};
const VIJAY: CompanyUser = {
  ...ASHA,
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  name: 'Vijay Rao',
  email: 'vijay@shop.com',
  mobile: null,
  isActive: false,
  mustChangePassword: false,
};
const ME: CompanyUser = {
  ...ASHA,
  id: ME_ID,
  name: 'Ravi Kumar',
  email: 'ravi@shop.com',
  role: { id: '3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b', name: 'Admin' },
  mustChangePassword: false,
};

const ALL_USER_PERMISSIONS: PermissionKey[] = [
  'settings.users.view',
  'settings.users.create',
  'settings.users.edit',
  'settings.users.deactivate',
];

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: {
      id: ME_ID,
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
    role: { id: ME.role.id, name: isAdmin ? 'Admin' : 'Staff', isAdmin },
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

const withRecords = (client: QueryClient) => {
  for (const user of [ASHA, VIJAY, ME]) client.setQueryData(usersApi.keys.detail(user.id), user);
};

describe('Users list page', () => {
  const routes: RouteObject[] = [{ path: '/settings/users', element: <UserListPage /> }];
  const withList = (client: QueryClient) => {
    client.setQueryData(usersApi.keys.list(toListQuery(defaultListState())), {
      items: [ASHA, VIJAY],
      total: 2,
      page: 1,
      pageSize: 50,
    });
  };

  it('shows name, email, mobile, role, status and the must-change-password badge', () => {
    const html = render('/settings/users', session(ALL_USER_PERMISSIONS), routes, withList);
    expect(html).toContain('Asha Patel');
    expect(html).toContain('asha@shop.com');
    expect(html).toContain('9876543210');
    expect(html).toContain('Staff');
    expect(html).toContain('Inactive');
    expect(html).toContain('Must change password');
    expect(html).toContain('2 records');
    expect(html).toContain('New user');
  });

  it('hides New user without the create permission', () => {
    const html = render('/settings/users', session(['settings.users.view']), routes, withList);
    expect(html).toContain('Asha Patel');
    expect(html).not.toContain('New user');
  });
});

describe('Users view page', () => {
  const routes: RouteObject[] = [{ path: '/settings/users/:id', element: <UserViewPage /> }];

  it('offers every action on another user to a user allowed all of them', () => {
    const html = render(
      `/settings/users/${ASHA.id}`,
      session(ALL_USER_PERMISSIONS),
      routes,
      withRecords,
    );
    expect(html).toContain('Asha Patel');
    expect(html).toContain('Must change password');
    expect(html).toContain('Deactivate');
    expect(html).toContain('Log out everywhere');
    expect(html).toContain('Reset password');
    expect(html).toContain(`href="/settings/users/${ASHA.id}/edit"`);
  });

  it('offers Activate for an inactive user', () => {
    const html = render(
      `/settings/users/${VIJAY.id}`,
      session(ALL_USER_PERMISSIONS),
      routes,
      withRecords,
    );
    expect(html).toContain('Activate');
    expect(html).not.toContain('Deactivate');
  });

  it('offers only Edit on your own account', () => {
    const html = render(
      `/settings/users/${ME_ID}`,
      session(ALL_USER_PERMISSIONS, true),
      routes,
      withRecords,
    );
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain(`href="/settings/users/${ME_ID}/edit"`);
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('Log out everywhere');
    expect(html).not.toContain('Reset password');
  });

  it('shows no action to a view-only user', () => {
    const html = render(
      `/settings/users/${ASHA.id}`,
      session(['settings.users.view']),
      routes,
      withRecords,
    );
    expect(html).toContain('Asha Patel');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('Log out everywhere');
    expect(html).not.toContain('Reset password');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/settings/users/not-an-id', session(ALL_USER_PERMISSIONS), routes);
    expect(html).toContain('Not found');
  });
});

describe('Users form pages', () => {
  it('renders the create form with the temporary password note', () => {
    const routes: RouteObject[] = [{ path: '/settings/users/new', element: <UserCreatePage /> }];
    const html = render('/settings/users/new', session(ALL_USER_PERMISSIONS), routes);
    expect(html).toContain('New user');
    for (const id of ['name', 'email', 'mobile', 'roleId', 'temporaryPassword']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('Tell the user this password; they must change it at first login.');
    expect(html).toContain('href="/settings/users"');
  });

  it('renders the edit form with the email read-only and no password field', () => {
    const routes: RouteObject[] = [{ path: '/settings/users/:id/edit', element: <UserEditPage /> }];
    const html = render(
      `/settings/users/${ASHA.id}/edit`,
      session(ALL_USER_PERMISSIONS),
      routes,
      withRecords,
    );
    expect(html).toContain('Edit Asha Patel');
    expect(html).toContain('value="asha@shop.com"');
    expect(html).toMatch(/id="email"[^>]*readOnly/);
    expect(html).not.toContain('id="temporaryPassword"');
    expect(html).toContain(`href="/settings/users/${ASHA.id}"`);
  });
});

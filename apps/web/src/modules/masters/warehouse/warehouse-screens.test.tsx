/**
 * Smoke test of the warehouse screens without a browser (same style as the UOM screens): the pages
 * are rendered to HTML with react-dom/server, with the query cache pre-filled.
 */
import type { PermissionKey, SessionResponse, Warehouse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { warehouseApi, warehouseNextCodeKey } from './warehouse.api';
import { WarehouseCreatePage, WarehouseEditPage } from './WarehouseFormPage';
import { WarehouseListPage } from './WarehouseListPage';
import { WarehouseViewPage } from './WarehouseViewPage';

const MAIN: Warehouse = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'WH-001',
  name: 'Main store',
  address: 'Plot 12, GIDC',
  usesBins: false,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const OLD: Warehouse = {
  ...MAIN,
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  code: 'WH-002',
  name: 'Old godown',
  address: null,
  isActive: false,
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

const withList = (client: QueryClient) => {
  client.setQueryData(warehouseApi.keys.list(toListQuery(defaultListState())), {
    items: [MAIN, OLD],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (client: QueryClient) => {
  client.setQueryData(warehouseApi.keys.detail(MAIN.id), MAIN);
};

describe('warehouse list page', () => {
  const routes: RouteObject[] = [{ path: '/masters/warehouses', element: <WarehouseListPage /> }];

  it('renders code, name, address and status from the server answer, with New and Export', () => {
    const html = render('/masters/warehouses', session([], true), routes, withList);
    expect(html).toContain('WH-001');
    expect(html).toContain('Main store');
    expect(html).toContain('Plot 12, GIDC');
    expect(html).toContain('Old godown');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New warehouse');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render(
      '/masters/warehouses',
      session(['masters.warehouse.view']),
      routes,
      withList,
    );
    expect(html).toContain('Main store');
    expect(html).not.toContain('New warehouse');
    expect(html).not.toContain('Export Excel');
  });
});

describe('warehouse view page', () => {
  const routes: RouteObject[] = [
    { path: '/masters/warehouses/:id', element: <WarehouseViewPage /> },
  ];

  it('shows every field with Edit and Deactivate for a user allowed both', () => {
    const html = render(
      `/masters/warehouses/${MAIN.id}`,
      session(['masters.warehouse.view', 'masters.warehouse.edit', 'masters.warehouse.deactivate']),
      routes,
      withRecord,
    );
    expect(html).toContain('WH-001');
    expect(html).toContain('Main store');
    expect(html).toContain('Plot 12, GIDC');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/warehouses/${MAIN.id}/edit"`);
  });

  it('shows neither action to a view-only user', () => {
    const html = render(
      `/masters/warehouses/${MAIN.id}`,
      session(['masters.warehouse.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('Main store');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/warehouses/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('warehouse form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/masters/warehouses/new', element: <WarehouseCreatePage /> },
  ];

  it('waits for the suggested code before showing the create form', () => {
    const html = render('/masters/warehouses/new', session([], true), createRoutes);
    expect(html).toContain('aria-label="Loading"');
    expect(html).not.toContain('id="code"');
  });

  it('prefills the create form with the suggested code, editable, with an address textarea', () => {
    const html = render('/masters/warehouses/new', session([], true), createRoutes, (client) => {
      client.setQueryData(warehouseNextCodeKey, { code: 'WH-003' });
    });
    expect(html).toContain('New warehouse');
    expect(html).toMatch(/id="code"[^>]*value="WH-003"/);
    expect(html).not.toMatch(/id="code"[^>]*disabled/);
    expect(html).toContain('id="name"');
    expect(html).toMatch(/<textarea[^>]*id="address"/);
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/warehouses"');
  });

  it('fills the edit form from the record, with Cancel back to its View page', () => {
    const routes: RouteObject[] = [
      { path: '/masters/warehouses/:id/edit', element: <WarehouseEditPage /> },
    ];
    const html = render(
      `/masters/warehouses/${MAIN.id}/edit`,
      session([], true),
      routes,
      withRecord,
    );
    expect(html).toContain('Edit WH-001');
    expect(html).toContain('value="WH-001"');
    expect(html).toContain('value="Main store"');
    expect(html).toContain('Plot 12, GIDC</textarea>');
    expect(html).toContain(`href="/masters/warehouses/${MAIN.id}"`);
  });
});

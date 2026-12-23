/**
 * Smoke test of the payment term screens without a browser (same style as the UOM screens): the
 * pages are rendered to HTML with react-dom/server, with the query cache pre-filled.
 */
import type { PaymentTerm, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { paymentTermApi } from './payment-term.api';
import { PaymentTermCreatePage, PaymentTermEditPage } from './PaymentTermFormPage';
import { PaymentTermListPage } from './PaymentTermListPage';
import { PaymentTermViewPage } from './PaymentTermViewPage';

const NET_30: PaymentTerm = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  name: 'Net 30',
  days: 30,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const ADVANCE: PaymentTerm = {
  ...NET_30,
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  name: 'Advance',
  days: 0,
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
  client.setQueryData(paymentTermApi.keys.list(toListQuery(defaultListState())), {
    items: [NET_30, ADVANCE],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (client: QueryClient) => {
  client.setQueryData(paymentTermApi.keys.detail(NET_30.id), NET_30);
};

describe('payment term list page', () => {
  const routes: RouteObject[] = [
    { path: '/masters/payment-terms', element: <PaymentTermListPage /> },
  ];

  it('renders name, days and status from the server answer, with New and Export', () => {
    const html = render('/masters/payment-terms', session([], true), routes, withList);
    expect(html).toContain('Net 30');
    expect(html).toContain('>30<');
    expect(html).toContain('Advance');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New payment term');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render(
      '/masters/payment-terms',
      session(['masters.paymentTerm.view']),
      routes,
      withList,
    );
    expect(html).toContain('Net 30');
    expect(html).not.toContain('New payment term');
    expect(html).not.toContain('Export Excel');
  });

  it('shows loading rows before the first answer', () => {
    const html = render('/masters/payment-terms', session([], true), routes);
    expect(html).toContain('data-slot="skeleton"');
  });
});

describe('payment term view page', () => {
  const routes: RouteObject[] = [
    { path: '/masters/payment-terms/:id', element: <PaymentTermViewPage /> },
  ];

  it('shows name and days with Edit and Deactivate for a user allowed both', () => {
    const html = render(
      `/masters/payment-terms/${NET_30.id}`,
      session([
        'masters.paymentTerm.view',
        'masters.paymentTerm.edit',
        'masters.paymentTerm.deactivate',
      ]),
      routes,
      withRecord,
    );
    expect(html).toContain('Net 30');
    expect(html).toContain('Days');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/payment-terms/${NET_30.id}/edit"`);
  });

  it('shows neither action to a view-only user', () => {
    const html = render(
      `/masters/payment-terms/${NET_30.id}`,
      session(['masters.paymentTerm.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('Net 30');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/payment-terms/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('payment term form page', () => {
  it('renders the create form with name and days (no code) and Save / Cancel', () => {
    const routes: RouteObject[] = [
      { path: '/masters/payment-terms/new', element: <PaymentTermCreatePage /> },
    ];
    const html = render('/masters/payment-terms/new', session([], true), routes);
    expect(html).toContain('New payment term');
    expect(html).not.toContain('id="code"');
    expect(html).toContain('id="name"');
    expect(html).toContain('id="days"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/payment-terms"');
  });

  it('fills the edit form from the record, with Cancel back to its View page', () => {
    const routes: RouteObject[] = [
      { path: '/masters/payment-terms/:id/edit', element: <PaymentTermEditPage /> },
    ];
    const html = render(
      `/masters/payment-terms/${NET_30.id}/edit`,
      session([], true),
      routes,
      withRecord,
    );
    expect(html).toContain('Edit Net 30');
    expect(html).toContain('value="Net 30"');
    expect(html).toContain('value="30"');
    expect(html).toContain(`href="/masters/payment-terms/${NET_30.id}"`);
  });
});

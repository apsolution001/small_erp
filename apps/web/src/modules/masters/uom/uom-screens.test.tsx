/**
 * Smoke test of the shell and the UOM screens without a browser: the pages are rendered to HTML
 * with react-dom/server (no DOM library needed), with the query cache pre-filled. It proves the
 * TanStack Table v9 wiring, the menu and the permission-gated buttons work at runtime.
 */
import type { PermissionKey, SessionResponse, Uom } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { toListQuery, defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { AppLayout } from '@/core/layout/AppLayout';
import { HomePage } from '@/core/pages/HomePage';
import { ThemeContext, type ThemeState } from '@/core/theme/theme-context';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { optionsQuery } from '@/core/options/options';
import { uomApi } from './uom.api';
import { UomCreatePage } from './UomFormPage';
import { UomListPage } from './UomListPage';
import { UomViewPage } from './UomViewPage';

const KG: Uom = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'KG',
  name: 'Kilogram',
  decimals: 3,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const TON: Uom = {
  ...KG,
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  code: 'TON',
  name: 'Tonne',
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

// The real ThemeProvider reads window.matchMedia, which the server render has not got.
const LIGHT_THEME: ThemeState = {
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => undefined,
};

function render(
  url: string,
  user: SessionResponse,
  routes: RouteObject[],
  fill?: (client: QueryClient) => void,
) {
  const queryClient = new QueryClient();
  fill?.(queryClient);
  // A data router like the app's (`useMatches` needs one), starting at `url`.
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={user}>
        <ThemeContext value={LIGHT_THEME}>
          <RouterProvider router={router} />
        </ThemeContext>
      </SessionContext>
    </QueryClientProvider>,
  );
  // React marks text boundaries with <!-- -->; drop them so assertions read naturally.
  return html.replaceAll('<!-- -->', '');
}

const withList = (client: QueryClient) => {
  client.setQueryData(uomApi.keys.list(toListQuery(defaultListState())), {
    items: [KG, TON],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

describe('app shell', () => {
  // Menu groups are an accordion: only the current page's group renders its links, so the menu
  // entries are checked on a Masters page (the home page content stands in for any page).
  const shell: RouteObject[] = [
    {
      element: <AppLayout />,
      children: [
        { index: true, element: <HomePage /> },
        { path: '*', element: <HomePage /> },
      ],
    },
  ];
  const groupLabel = (label: string) => new RegExp(`data-sidebar="group-label"[^>]*>${label}<`);

  it('shows Units under Masters for a user who can view it, with the user menu', () => {
    const html = render('/masters/uoms', session(['masters.uom.view', 'masters.item.view']), shell);
    expect(html).toContain('Dashboard');
    expect(html).toMatch(groupLabel('Masters'));
    expect(html).toContain('Units (UOM)');
    expect(html).toContain('href="/masters/uoms"');
    expect(html).toContain('Account menu for Ravi Kumar');
    expect(html).toContain('Welcome, Ravi Kumar');
  });

  it('shows the group labels but no group links on the home page', () => {
    const html = render('/', session(['masters.uom.view', 'masters.item.view']), shell);
    expect(html).toContain('Dashboard');
    expect(html).toMatch(groupLabel('Masters'));
    expect(html).not.toContain('href="/masters/uoms"');
    expect(html).not.toContain('href="/masters/items"');
    expect(html).toContain('Welcome, Ravi Kumar');
  });

  it('shows a lone visible screen as a plain link, with no group label, even on home', () => {
    const html = render('/', session(['masters.uom.view']), shell);
    expect(html).toContain('href="/masters/uoms"');
    expect(html).not.toMatch(groupLabel('Masters'));
  });

  it('shows only the screens the user can view, and hides empty groups', () => {
    const html = render('/masters/items', session(['masters.item.view']), shell);
    expect(html).toContain('Items');
    expect(html).toContain('href="/masters/items"');
    expect(html).not.toContain('Units (UOM)');
    expect(html).not.toContain('Customers');
    // Masters holds one visible screen, so it shows as a plain link with no group label.
    expect(html).not.toMatch(groupLabel('Masters'));
    expect(html).not.toMatch(groupLabel('Settings'));
    expect(html).not.toContain('>Settings<');
  });
});

describe('UOM list page', () => {
  const routes: RouteObject[] = [{ path: '/masters/uoms', element: <UomListPage /> }];

  it('renders the rows from the server answer, with status badges and the pager', () => {
    const html = render('/masters/uoms', session([], true), routes, withList);
    expect(html).toContain('Kilogram');
    expect(html).toContain('TON');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('Page 1 of 1');
    expect(html).toContain('New unit');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/masters/uoms', session(['masters.uom.view']), routes, withList);
    expect(html).toContain('Kilogram');
    expect(html).not.toContain('New unit');
    expect(html).not.toContain('Export Excel');
  });

  it('shows loading rows before the first answer', () => {
    const html = render('/masters/uoms', session([], true), routes);
    expect(html).toContain('data-slot="skeleton"');
  });
});

describe('UOM view page', () => {
  const routes: RouteObject[] = [{ path: '/masters/uoms/:id', element: <UomViewPage /> }];
  const withRecord = (client: QueryClient) => {
    client.setQueryData(uomApi.keys.detail(KG.id), KG);
  };

  it('shows the unit with Edit and Deactivate for a user allowed both', () => {
    const html = render(
      `/masters/uoms/${KG.id}`,
      session(['masters.uom.view', 'masters.uom.edit', 'masters.uom.deactivate']),
      routes,
      withRecord,
    );
    expect(html).toContain('Kilogram');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/uoms/${KG.id}/edit"`);
  });

  it('shows neither action to a view-only user', () => {
    const html = render(
      `/masters/uoms/${KG.id}`,
      session(['masters.uom.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('Kilogram');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/uoms/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('UOM form page', () => {
  it('renders the create form with its fields and Save / Cancel', () => {
    const routes: RouteObject[] = [{ path: '/masters/uoms/new', element: <UomCreatePage /> }];
    const html = render('/masters/uoms/new', session([], true), routes);
    expect(html).toContain('New unit');
    expect(html).toContain('id="code"');
    expect(html).toContain('id="name"');
    expect(html).toContain('id="decimals"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/uoms"');
  });
});

describe('OptionsCombobox', () => {
  it('shows the saved value by name, with an Inactive badge, from the include answer', () => {
    const routes: RouteObject[] = [
      {
        path: '/',
        element: (
          <OptionsCombobox source={uomApi.options} value={TON.id} onChange={() => undefined} />
        ),
      },
    ];
    const html = render('/', session([], true), routes, (client) => {
      client.setQueryData([...uomApi.options.key, optionsQuery('', TON.id)], {
        items: [{ id: TON.id, code: TON.code, name: TON.name, isActive: false }],
        truncated: false,
      });
    });
    expect(html).toContain('TON — Tonne');
    expect(html).toContain('Inactive');
  });

  it('shows the placeholder when nothing is chosen', () => {
    const routes: RouteObject[] = [
      {
        path: '/',
        element: (
          <OptionsCombobox
            source={uomApi.options}
            value={null}
            placeholder="Choose a unit"
            onChange={() => undefined}
          />
        ),
      },
    ];
    expect(render('/', session([], true), routes)).toContain('Choose a unit');
  });
});

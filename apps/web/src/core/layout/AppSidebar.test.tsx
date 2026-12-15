/**
 * The sidebar's menu groups are an accordion. Rendered to HTML with react-dom/server (the web tests
 * run without a DOM library), so this covers the state on load: which group starts open, that a
 * closed group renders none of its links, and that desktop icon mode shows every group open.
 */
import type { PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SessionContext } from '../auth/session-context';
import { AppSidebar } from './AppSidebar';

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
    role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Role', isAdmin },
    permissions,
  };
}

const ADMIN = session([], true);

function render(url: string, user: SessionResponse = ADMIN, sidebarOpen = true) {
  const router = createMemoryRouter([{ path: '*', element: <AppSidebar /> }], {
    initialEntries: [url],
  });
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <SessionContext value={user}>
        <TooltipProvider>
          <SidebarProvider defaultOpen={sidebarOpen}>
            <RouterProvider router={router} />
          </SidebarProvider>
        </TooltipProvider>
      </SessionContext>
    </QueryClientProvider>,
  ).replaceAll('<!-- -->', '');
}

interface RenderedGroup {
  readonly label: string;
  readonly state: string;
  readonly hrefs: readonly string[];
}

/** Each collapsible menu group: its label, open/closed state and the links rendered inside it. */
function groups(html: string): RenderedGroup[] {
  return html
    .split('data-slot="collapsible"')
    .slice(1)
    .map((part) => ({
      label: /data-sidebar="group-label"[^>]*>([^<]+)</.exec(part)?.[1] ?? '',
      state: /data-state="(open|closed)"/.exec(part)?.[1] ?? '',
      hrefs: [...part.matchAll(/href="([^"]+)"/g)].map((match) => match[1] ?? ''),
    }));
}

const openLabels = (html: string) =>
  groups(html)
    .filter((group) => group.state === 'open')
    .map((group) => group.label);

const ALL_LABELS = [
  'Masters',
  'CRM',
  'Sales',
  'Purchase',
  'Inventory',
  'Accounts',
  'Production',
  'Projects',
  'Settings',
];

describe('AppSidebar menu groups', () => {
  it('shows every visible group as a closed accordion on the home page', () => {
    const html = render('/');
    const rendered = groups(html);
    expect(rendered.map((group) => group.label)).toEqual(ALL_LABELS);
    expect(openLabels(html)).toEqual([]);
    // Closed groups render no links at all; only the Dashboard and the header logo link remain.
    expect(rendered.every((group) => group.hrefs.length === 0)).toBe(true);
    expect(html).not.toContain('href="/masters/uoms"');
    expect(html).not.toContain('href="/inventory/bins"');
    expect(html).toContain('Dashboard');
  });

  it.each([
    ['/masters/uoms', 'Masters', '/masters/uoms'],
    ['/masters/uoms/7/edit', 'Masters', '/masters/uoms'],
    ['/crm/leads', 'CRM', '/crm/leads'],
    ['/sales/invoices/new', 'Sales', '/sales/invoices'],
    ['/purchase/orders', 'Purchase', '/purchase/orders'],
    ['/inventory/bins', 'Inventory', '/inventory/bins'],
    ['/accounts/receipts', 'Accounts', '/accounts/receipts'],
    ['/production/daily-production', 'Production', '/production/daily-production'],
    ['/projects', 'Projects', '/projects'],
    ['/settings/roles', 'Settings', '/settings/roles'],
  ])('on %s only the %s group is open, with its links', (url, label, href) => {
    const html = render(url);
    expect(openLabels(html)).toEqual([label]);
    const rendered = groups(html);
    const open = rendered.find((group) => group.label === label);
    expect(open?.hrefs).toContain(href);
    // Every other group stays closed and renders none of its links.
    for (const group of rendered.filter((g) => g.label !== label)) {
      expect(group.state).toBe('closed');
      expect(group.hrefs).toEqual([]);
    }
  });

  it('renders every link of the open group, and the open page is the active one', () => {
    const html = render('/inventory/stock-ledger');
    const inventory = groups(html).find((group) => group.label === 'Inventory');
    expect(inventory?.hrefs).toEqual([
      '/inventory/bins',
      '/inventory/opening-stock',
      '/inventory/adjustments',
      '/inventory/stock-transfers',
      '/inventory/stock-ledger',
      '/inventory/stock-on-hand',
      '/inventory/low-stock',
    ]);
    expect(html).toMatch(/data-active="true"[^>]*href="\/inventory\/stock-ledger"/);
  });

  it('opens no group on a page outside the menu', () => {
    expect(openLabels(render('/profile'))).toEqual([]);
  });

  it('opens no group when the page is not in the user’s menu, and hides empty groups', () => {
    const user = session(['masters.item.view', 'sales.order.view']);
    const html = render('/settings/users', user);
    expect(groups(html).map((group) => group.label)).toEqual(['Masters', 'Sales']);
    expect(openLabels(html)).toEqual([]);
  });

  it('in desktop icon mode shows every group open, so every icon is reachable', () => {
    const html = render('/', ADMIN, false);
    expect(html).toContain('data-state="collapsed"');
    const rendered = groups(html);
    expect(rendered.map((group) => group.label)).toEqual(ALL_LABELS);
    expect(rendered.every((group) => group.state === 'open')).toBe(true);
    expect(html).toContain('href="/masters/uoms"');
    expect(html).toContain('href="/inventory/bins"');
    expect(html).toContain('href="/settings/roles"');
  });

  it('in icon mode on a group page still shows every group open', () => {
    const html = render('/sales/orders', ADMIN, false);
    expect(openLabels(html)).toEqual(ALL_LABELS);
  });

  it('marks the open group’s label button as expanded for screen readers', () => {
    const html = render('/crm/leads');
    expect(html).toMatch(/aria-expanded="true"[^>]*data-sidebar="group-label"[^>]*>CRM</);
    expect(html).toMatch(/aria-expanded="false"[^>]*data-sidebar="group-label"[^>]*>Masters</);
  });
});

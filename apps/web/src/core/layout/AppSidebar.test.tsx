/**
 * The sidebar's menu groups are an accordion. Rendered to HTML with react-dom/server (the web tests
 * run without a DOM library), so this covers the state on load: which group starts open, that a
 * closed group renders none of its links, that desktop icon mode shows every group open, and that
 * a group with a single visible screen shows that screen directly, with no group label.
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
  /** True for an accordion group (label + collapsible); false for a plain group of links. */
  readonly collapsible: boolean;
  readonly label: string;
  readonly state: string;
  readonly hrefs: readonly string[];
}

/**
 * Every sidebar group in render order (the Dashboard group first). An accordion group's root div
 * carries `data-slot="collapsible"`; a plain group (Dashboard, or a menu group with one screen)
 * carries `data-slot="sidebar-group"`.
 */
function allGroups(html: string): RenderedGroup[] {
  return html
    .split(/(?=<div data-slot="(?:collapsible|sidebar-group)" data-sidebar="group")/)
    .slice(1)
    .map((part) => {
      const collapsible = part.startsWith('<div data-slot="collapsible"');
      return {
        collapsible,
        label: /data-sidebar="group-label"[^>]*>([^<]+)</.exec(part)?.[1] ?? '',
        state: collapsible ? (/data-state="(open|closed)"/.exec(part)?.[1] ?? '') : '',
        hrefs: [...part.matchAll(/href="([^"]+)"/g)].map((match) => match[1] ?? ''),
      };
    });
}

/** The accordion groups: label, open/closed state and the links rendered inside each. */
const groups = (html: string) => allGroups(html).filter((group) => group.collapsible);

/** The links of the plain groups: the Dashboard, then each single-screen menu group. */
const plainHrefs = (html: string) =>
  allGroups(html)
    .filter((group) => !group.collapsible)
    .flatMap((group) => group.hrefs);

/** Every group label in the HTML, whatever group it belongs to. */
const groupLabels = (html: string) =>
  [...html.matchAll(/data-sidebar="group-label"[^>]*>([^<]+)</g)].map((match) => match[1] ?? '');

const openLabels = (html: string) =>
  groups(html)
    .filter((group) => group.state === 'open')
    .map((group) => group.label);

/** Admin's accordion groups. Production holds one screen, so it has none. */
const ALL_LABELS = ['Masters', 'CRM', 'Sales', 'Purchase', 'Inventory', 'Accounts', 'Settings'];

/** Admin's single-screen groups, shown as plain links after the Dashboard. */
const SINGLE_LINKS = ['/production/daily-production'];

describe('AppSidebar menu groups', () => {
  it('shows every multi-screen group as a closed accordion on the home page', () => {
    const html = render('/dashboard');
    const rendered = groups(html);
    expect(rendered.map((group) => group.label)).toEqual(ALL_LABELS);
    expect(groupLabels(html)).toEqual(ALL_LABELS);
    expect(openLabels(html)).toEqual([]);
    // Closed groups render no links at all.
    expect(rendered.every((group) => group.hrefs.length === 0)).toBe(true);
    expect(html).not.toContain('href="/masters/uoms"');
    expect(html).not.toContain('href="/inventory/bins"');
    // Only the Dashboard and the single-screen groups' links show (plus the header logo link).
    expect(plainHrefs(html)).toEqual(['/dashboard', ...SINGLE_LINKS]);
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
    ['/settings/roles', 'Settings', '/settings/roles'],
    ['/settings/subscription', 'Settings', '/settings/subscription'],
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
    // The single-screen groups' links show on every page.
    expect(plainHrefs(html)).toEqual(['/dashboard', ...SINGLE_LINKS]);
  });

  it.each([
    ['/production/daily-production', '/production/daily-production'],
    ['/production/daily-production/4/edit', '/production/daily-production'],
  ])('on %s the single-screen link is active and every accordion stays closed', (url, href) => {
    const html = render(url);
    expect(openLabels(html)).toEqual([]);
    expect(groups(html).every((group) => group.hrefs.length === 0)).toBe(true);
    expect(plainHrefs(html)).toEqual(['/dashboard', ...SINGLE_LINKS]);
    expect(html).toMatch(new RegExp(`data-active="true"[^>]*href="${href}"`));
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
    const user = session([
      'masters.item.view',
      'masters.uom.view',
      'sales.order.view',
      'sales.invoice.view',
    ]);
    const html = render('/settings/users', user);
    expect(groups(html).map((group) => group.label)).toEqual(['Masters', 'Sales']);
    expect(openLabels(html)).toEqual([]);
    expect(plainHrefs(html)).toEqual(['/dashboard']);
    expect(html).not.toContain('href="/settings/users"');
  });

  it('a group with one visible screen shows that link with no group label, even on the dashboard', () => {
    // Masters and Sales each hold only one screen this user may view.
    const user = session(['masters.item.view', 'sales.order.view']);
    const html = render('/dashboard', user);
    expect(groups(html)).toEqual([]);
    expect(groupLabels(html)).toEqual([]);
    expect(html).not.toContain('data-slot="collapsible"');
    expect(plainHrefs(html)).toEqual(['/dashboard', '/masters/items', '/sales/orders']);
    expect(html).not.toContain('>Masters<');
    expect(html).not.toContain('>Sales<');
  });

  it('a group with two or more visible screens keeps its collapsible label', () => {
    // Masters has two screens (an accordion); Sales has one (a plain link).
    const user = session(['masters.item.view', 'masters.uom.view', 'sales.order.view']);
    const html = render('/dashboard', user);
    expect(groupLabels(html)).toEqual(['Masters']);
    expect(groups(html)).toEqual([
      { collapsible: true, label: 'Masters', state: 'closed', hrefs: [] },
    ]);
    expect(plainHrefs(html)).toEqual(['/dashboard', '/sales/orders']);

    const onPage = render('/masters/uoms', user);
    expect(openLabels(onPage)).toEqual(['Masters']);
    expect(groups(onPage)[0]?.hrefs).toEqual(['/masters/items', '/masters/uoms']);
  });

  it('company settings view shows Company settings and Subscription as one accordion', () => {
    const user = session(['masters.company.view']);
    const html = render('/settings/subscription', user);
    expect(openLabels(html)).toEqual(['Settings']);
    expect(groups(html)[0]?.hrefs).toEqual(['/settings/company', '/settings/subscription']);
    expect(html).toContain('>Subscription<');
  });

  it('in desktop icon mode shows every group open, so every icon is reachable', () => {
    const html = render('/dashboard', ADMIN, false);
    expect(html).toContain('data-state="collapsed"');
    const rendered = groups(html);
    expect(rendered.map((group) => group.label)).toEqual(ALL_LABELS);
    expect(rendered.every((group) => group.state === 'open')).toBe(true);
    expect(html).toContain('href="/masters/uoms"');
    expect(html).toContain('href="/inventory/bins"');
    expect(html).toContain('href="/settings/roles"');
    expect(plainHrefs(html)).toEqual(['/dashboard', ...SINGLE_LINKS]);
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

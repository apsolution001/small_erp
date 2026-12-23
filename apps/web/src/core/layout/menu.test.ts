import { SCREENS, type PermissionKey, type ScreenKey } from '@erp/shared';
import { Box } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { PermissionSubject } from '../permissions/permissions';
import { breadcrumbsFromMatches } from './breadcrumbs';
import { initials } from './initials';
import {
  activeMenuGroup,
  isMenuPathActive,
  MENU_ENTRIES,
  MENU_GROUPS,
  visibleMenu,
  type MenuEntry,
} from './menu';

function user(permissions: PermissionKey[], isAdmin = false): PermissionSubject {
  return {
    role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Role', isAdmin },
    permissions,
  };
}

const entry = (screen: ScreenKey, built = true): MenuEntry => ({
  screen,
  path: `/${screen}`,
  icon: Box,
  built,
});

const ENTRIES: MenuEntry[] = [
  entry('masters.item'),
  entry('masters.uom'),
  entry('masters.customer', false),
  entry('settings.users'),
];

const shape = (groups: ReturnType<typeof visibleMenu>) =>
  groups.map((group) => [group.id, group.items.map((item) => item.screen)]);

describe('visibleMenu', () => {
  it('shows built screens the user can view, in config order', () => {
    const groups = visibleMenu(
      user(['masters.uom.view', 'masters.item.view', 'settings.users.view']),
      ENTRIES,
    );
    expect(shape(groups)).toEqual([
      ['masters', ['masters.item', 'masters.uom']],
      ['settings', ['settings.users']],
    ]);
  });

  it('hides screens without view permission, and groups left empty', () => {
    expect(
      shape(visibleMenu(user(['masters.uom.view', 'settings.users.create']), ENTRIES)),
    ).toEqual([['masters', ['masters.uom']]]);
  });

  it('never shows an unbuilt screen, even to Admin', () => {
    const screens = visibleMenu(user([], true), ENTRIES).flatMap((group) =>
      group.items.map((item) => item.screen),
    );
    expect(screens).not.toContain('masters.customer');
    expect(screens).toEqual(['masters.item', 'masters.uom', 'settings.users']);
  });

  it('shows nothing without a session or permissions', () => {
    expect(visibleMenu(null, ENTRIES)).toEqual([]);
    expect(visibleMenu(user([]), ENTRIES)).toEqual([]);
  });

  it('takes labels from the shared SCREENS registry', () => {
    const [masters] = visibleMenu(user(['masters.uom.view']), ENTRIES);
    expect(masters?.items[0]).toMatchObject({
      label: SCREENS['masters.uom'].label,
      path: '/masters.uom',
    });
  });

  it('keeps the ERP group order', () => {
    expect(MENU_GROUPS.map((group) => group.id)).toEqual([
      'masters',
      'crm',
      'sales',
      'purchase',
      'inventory',
      'accounts',
      'production',
      'projects',
      'settings',
    ]);
  });
});

describe('the menu config', () => {
  it('lists every screen of the registry at least once, with a unique path', () => {
    const screens = MENU_ENTRIES.map((menuEntry) => menuEntry.screen);
    expect([...new Set(screens)].sort()).toEqual(Object.keys(SCREENS).sort());
    const paths = MENU_ENTRIES.map((menuEntry) => menuEntry.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('shows every built screen to an Admin: masters, CRM, sales, projects and settings', () => {
    const paths = visibleMenu(user([], true)).flatMap((group) => group.items.map((i) => i.path));
    expect(paths).toEqual(
      expect.arrayContaining([
        '/masters/customers',
        '/masters/suppliers',
        '/masters/items',
        '/masters/uoms',
        '/masters/warehouses',
        '/masters/payment-terms',
        '/masters/shifts',
        '/settings/company',
        '/settings/subscription',
        '/settings/users',
        '/settings/roles',
        '/crm/leads',
        '/masters/contact-persons',
        '/crm/activities',
        '/sales/quotations',
        '/sales/orders',
        '/sales/delivery-challans',
        '/sales/invoices',
        '/sales/returns',
        '/purchase/orders',
        '/purchase/receipts',
        '/purchase/bills',
        '/purchase/returns',
        '/inventory/bins',
        '/inventory/opening-stock',
        '/inventory/adjustments',
        '/inventory/stock-transfers',
        '/inventory/stock-ledger',
        '/inventory/stock-on-hand',
        '/inventory/low-stock',
        '/accounts/receipts',
        '/accounts/payments',
        '/accounts/ledger',
        '/accounts/outstanding',
        '/accounts/gst-tds',
        '/production/daily-production',
        '/projects',
      ]),
    );
    expect(paths).toHaveLength(37);
  });

  it('uses the label override for a second page of a screen, sharing its view permission', () => {
    const settings = visibleMenu(user(['masters.company.view'])).find(
      (group) => group.id === 'settings',
    );
    expect(settings?.items).toEqual([
      expect.objectContaining({
        screen: 'masters.company',
        path: '/settings/company',
        label: SCREENS['masters.company'].label,
      }),
      expect.objectContaining({
        screen: 'masters.company',
        path: '/settings/subscription',
        label: 'Subscription',
      }),
    ]);
    expect(SCREENS['masters.company'].label).not.toBe('Subscription');
  });

  it('shows Contact persons in Masters (after Suppliers) and Activities in CRM, no Opportunities', () => {
    const groups = visibleMenu(user([], true));
    const masters = groups.find((group) => group.id === 'masters');
    const crm = groups.find((group) => group.id === 'crm');
    expect(masters?.items.slice(0, 3).map((item) => [item.label, item.path])).toEqual([
      [SCREENS['masters.customer'].label, '/masters/customers'],
      [SCREENS['masters.supplier'].label, '/masters/suppliers'],
      ['Contact persons', '/masters/contact-persons'],
    ]);
    expect(crm?.items.map((item) => [item.label, item.path])).toEqual([
      ['Leads', '/crm/leads'],
      ['Activities', '/crm/activities'],
    ]);
    const paths = groups.flatMap((group) => group.items.map((item) => item.path));
    expect(paths.some((path) => path.includes('opportunit') || path.includes('follow-up'))).toBe(
      false,
    );
  });

  it('Contact persons follow crm.contact.view; they open the Masters group', () => {
    const groups = visibleMenu(user(['crm.contact.view']));
    expect(shape(groups)).toEqual([['masters', ['crm.contact']]]);
    expect(activeMenuGroup(groups, '/masters/contact-persons/new')).toBe('masters');
    expect(activeMenuGroup(visibleMenu(user([], true)), '/crm/activities/7/edit')).toBe('crm');
  });

  it('shows the sales documents in sales order, filtered by view permission', () => {
    const [sales] = visibleMenu(
      user(['sales.order.view', 'sales.invoice.view', 'sales.return.create']),
    );
    expect(sales?.id).toBe('sales');
    expect(sales?.items.map((item) => item.path)).toEqual(['/sales/orders', '/sales/invoices']);
    const full = visibleMenu(user([], true)).find((group) => group.id === 'sales');
    expect(full?.items.map((item) => item.path)).toEqual([
      '/sales/quotations',
      '/sales/orders',
      '/sales/delivery-challans',
      '/sales/invoices',
      '/sales/returns',
    ]);
  });
});

describe('isMenuPathActive', () => {
  it.each([
    ['/', '/', true],
    ['/masters/uoms', '/', false],
    ['/masters/uoms', '/masters/uoms', true],
    ['/masters/uoms/new', '/masters/uoms', true],
    ['/masters/uoms/1/edit', '/masters/uoms', true],
    ['/masters/uomsx', '/masters/uoms', false],
    ['/masters', '/masters/uoms', false],
  ])('%s with link %s → %s', (pathname, path, active) => {
    expect(isMenuPathActive(pathname, path)).toBe(active);
  });
});

describe('activeMenuGroup', () => {
  const admin = visibleMenu(user([], true));

  it.each([
    ['/masters/uoms', 'masters'],
    ['/masters/uoms/7/edit', 'masters'],
    ['/crm/leads/new', 'crm'],
    ['/sales/delivery-challans', 'sales'],
    ['/purchase/receipts/9', 'purchase'],
    ['/inventory/bins', 'inventory'],
    ['/accounts/gst-tds', 'accounts'],
    ['/production/daily-production', 'production'],
    ['/projects/3', 'projects'],
    ['/settings/company', 'settings'],
    ['/settings/roles/1/edit', 'settings'],
  ])('%s opens the %s group', (pathname, group) => {
    expect(activeMenuGroup(admin, pathname)).toBe(group);
  });

  it.each([['/'], ['/masters'], ['/masters/uomsx'], ['/profile'], ['/nowhere/at/all']])(
    '%s is outside every group → null (all groups start closed)',
    (pathname) => {
      expect(activeMenuGroup(admin, pathname)).toBeNull();
    },
  );

  it('only looks at the groups the user can see', () => {
    const groups = visibleMenu(user(['masters.item.view']));
    expect(activeMenuGroup(groups, '/masters/items')).toBe('masters');
    // A page whose menu entry the user cannot see opens no group.
    expect(activeMenuGroup(groups, '/masters/uoms')).toBeNull();
    expect(activeMenuGroup(groups, '/settings/users')).toBeNull();
    expect(activeMenuGroup([], '/masters/items')).toBeNull();
  });
});

describe('breadcrumbsFromMatches', () => {
  it('builds crumbs from route handles; group crumbs and the current page are not links', () => {
    const crumbs = breadcrumbsFromMatches([
      { pathname: '/', handle: undefined },
      { pathname: '/masters', handle: { breadcrumb: 'Masters', breadcrumbLink: false } },
      { pathname: '/masters/uoms', handle: { breadcrumb: 'Units (UOM)' } },
      { pathname: '/masters/uoms/7', handle: { breadcrumb: 'Details' } },
      { pathname: '/masters/uoms/7/edit', handle: { breadcrumb: 'Edit' } },
      { pathname: '/masters/uoms/7/edit', handle: null },
    ]);
    expect(crumbs).toEqual([
      { label: 'Masters', href: null },
      { label: 'Units (UOM)', href: '/masters/uoms' },
      { label: 'Details', href: '/masters/uoms/7' },
      { label: 'Edit', href: null },
    ]);
  });

  it('is empty on the home page and ignores odd handles', () => {
    expect(breadcrumbsFromMatches([{ pathname: '/', handle: { breadcrumb: '' } }])).toEqual([]);
    expect(breadcrumbsFromMatches([{ pathname: '/', handle: 'Home' }])).toEqual([]);
    expect(breadcrumbsFromMatches([{ pathname: '/', handle: { breadcrumb: 42 } }])).toEqual([]);
  });
});

describe('initials', () => {
  it.each([
    ['Ravi Kumar', 'RK'],
    ['ravi', 'RA'],
    ['  Ravi  Kumar Shah ', 'RS'],
    ['', '?'],
  ])('%j → %j', (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

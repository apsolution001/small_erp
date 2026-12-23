/**
 * Smoke test of the Item screens without a browser (same style as `uom-screens.test.tsx`): pages
 * rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { Item, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { uomApi } from '../uom/uom.api';
import { itemApi, itemNextCodeKey } from './item.api';
import { toItemInput } from './item-form-values';
import { ItemCreatePage, ItemEditPage } from './ItemFormPage';
import { ItemListPage } from './ItemListPage';
import { ItemViewPage } from './ItemViewPage';

const NOS = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'NOS',
  name: 'Numbers',
  decimals: 0,
};

const BOLT: Item = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Hex bolt M10',
  itemType: 'RM',
  isSales: true,
  isPurchase: true,
  uom: NOS,
  hsnCode: '7318',
  gstRate: 18,
  salePrice: '12.50',
  purchasePrice: '9.75',
  reorderLevel: '500',
  maxStockLevel: '0.000',
  description: 'Zinc plated',
  taxType: 'TAXABLE',
  defaultSupplier: null,
  minOrderQty: '0.000',
  leadTimeDays: 0,
  defaultWarehouse: null,
  brand: null,
  partNumber: null,
  size: null,
  materialGrade: null,
  weightPerUnit: '0.000',
  barcode: null,
  secondUom: null,
  secondUomFactor: null,
  photoUpdatedAt: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const SCRAP: Item = {
  ...BOLT,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  code: 'ITEM-0002',
  name: 'Steel turnings',
  itemType: 'SCRAP',
  isSales: true,
  hsnCode: null,
  gstRate: 5,
  description: null,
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
  client.setQueryData(itemApi.keys.list(toListQuery(defaultListState())), {
    items: [BOLT, SCRAP],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (client: QueryClient) => {
  client.setQueryData(itemApi.keys.detail(BOLT.id), BOLT);
};

describe('Item list page', () => {
  const routes: RouteObject[] = [{ path: '/masters/items', element: <ItemListPage /> }];

  it('renders the rows with type label, unit, GST %, sale price and status', () => {
    const html = render('/masters/items', session([], true), routes, withList);
    expect(html).toContain('Hex bolt M10');
    expect(html).toContain('Raw material');
    expect(html).toContain('Scrap');
    expect(html).toContain('NOS');
    expect(html).toContain('18%');
    expect(html).toContain('12.50');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New item');
    expect(html).toContain('Export Excel');
  });

  it('offers the item type filter next to the status filter', () => {
    const html = render('/masters/items', session([], true), routes, withList);
    expect(html).toContain('aria-label="Item type"');
    expect(html).toContain('aria-label="Status"');
  });

  it('reads the type filter from the URL and asks the API for it', () => {
    const html = render('/masters/items?itemType=SCRAP', session([], true), routes, (client) => {
      client.setQueryData(
        itemApi.keys.list(toListQuery({ ...defaultListState(), filters: { itemType: 'SCRAP' } })),
        { items: [SCRAP], total: 1, page: 1, pageSize: 50 },
      );
    });
    expect(html).toContain('Steel turnings');
    expect(html).not.toContain('Hex bolt M10');
    expect(html).toContain('1 record');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/masters/items', session(['masters.item.view']), routes, withList);
    expect(html).toContain('Hex bolt M10');
    expect(html).not.toContain('New item');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Item view page', () => {
  const routes: RouteObject[] = [{ path: '/masters/items/:id', element: <ItemViewPage /> }];

  it('shows every field, the unit as "code – name", with Edit and Deactivate', () => {
    const html = render(
      `/masters/items/${BOLT.id}`,
      session(['masters.item.view', 'masters.item.edit', 'masters.item.deactivate']),
      routes,
      withRecord,
    );
    expect(html).toContain('Hex bolt M10');
    expect(html).toContain('Raw material');
    expect(html).toContain('NOS – Numbers');
    expect(html).toContain('7318');
    expect(html).toContain('18%');
    expect(html).toContain('12.50');
    expect(html).toContain('9.75');
    expect(html).toContain('500 NOS');
    expect(html).toContain('Zinc plated');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/items/${BOLT.id}/edit"`);
  });

  it('shows neither action to a view-only user', () => {
    const html = render(
      `/masters/items/${BOLT.id}`,
      session(['masters.item.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('Hex bolt M10');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/items/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Item form page', () => {
  const createRoutes: RouteObject[] = [{ path: '/masters/items/new', element: <ItemCreatePage /> }];

  it('waits for the suggested code before showing the create form', () => {
    const html = render('/masters/items/new', session([], true), createRoutes);
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('id="code"');
  });

  it('opens the create form with the suggested code and every field', () => {
    const html = render('/masters/items/new', session([], true), createRoutes, (client) => {
      client.setQueryData(itemNextCodeKey, { code: 'ITEM-0003' });
    });
    expect(html).toContain('New item');
    expect(html).toContain('value="ITEM-0003"');
    for (const id of [
      'code',
      'name',
      'itemType',
      'uomId',
      'hsnCode',
      'gstRate',
      'salePrice',
      'purchasePrice',
      'reorderLevel',
      'description',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('Choose a type');
    expect(html).toContain('Choose a unit');
    expect(html).toContain('Choose a rate');
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/items"');
  });

  it('opens the edit form with the saved values and the unit by name', () => {
    const routes: RouteObject[] = [{ path: '/masters/items/:id/edit', element: <ItemEditPage /> }];
    const html = render(`/masters/items/${BOLT.id}/edit`, session([], true), routes, (client) => {
      withRecord(client);
      client.setQueryData([...uomApi.options.key, optionsQuery('', NOS.id)], {
        items: [{ id: NOS.id, code: NOS.code, name: NOS.name, isActive: true }],
        truncated: false,
      });
    });
    expect(html).toContain('Edit ITEM-0001');
    expect(html).toContain('value="Hex bolt M10"');
    expect(html).toContain('value="7318"');
    expect(html).toContain('value="12.50"');
    expect(html).toContain('NOS — Numbers');
    // Radix Select fills its label in on the client; on the server a chosen value shows no placeholder.
    expect(html).not.toContain('Choose a type');
    expect(html).not.toContain('Choose a rate');
    expect(html).toContain(`href="/masters/items/${BOLT.id}"`);
  });
});

describe('toItemInput', () => {
  const values = {
    code: 'item-9',
    name: 'Washer',
    itemType: 'FG',
    isSales: true,
    isPurchase: true,
    uomId: NOS.id,
    hsnCode: '',
    gstRate: '18',
    salePrice: '1.5',
    purchasePrice: '0',
    reorderLevel: '0',
    maxStockLevel: '0',
    description: '',
    taxType: 'TAXABLE',
    defaultSupplierId: '',
    minOrderQty: '0',
    leadTimeDays: '0',
    defaultWarehouseId: '',
    brand: '',
    partNumber: '',
    size: '',
    materialGrade: '',
    weightPerUnit: '0',
    barcode: '',
    secondUomId: '',
    secondUomFactor: '',
  };

  it('sends what the user typed, amounts as text', () => {
    expect(toItemInput(values)).toEqual({
      ...values,
      defaultSupplierId: null,
      defaultWarehouseId: null,
      secondUomId: null,
      secondUomFactor: null,
    });
  });

  it('leaves out a GST rate not chosen, so it is never saved as 0%', () => {
    const input = toItemInput({ ...values, gstRate: '' });
    expect(input.gstRate).toBeUndefined();
    expect(JSON.parse(JSON.stringify(input))).not.toHaveProperty('gstRate');
  });
});

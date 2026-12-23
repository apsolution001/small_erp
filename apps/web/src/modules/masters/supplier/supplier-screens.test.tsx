/**
 * Smoke test of the Supplier screens without a browser (same style as the UOM screens test): pages
 * are rendered to HTML with react-dom/server, with the query cache pre-filled. It proves the
 * columns, the nested address and payment term, the next-code prefill and the permission-gated
 * buttons work at runtime.
 */
import type { PermissionKey, SessionResponse, SupplierDetail } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { personCell, primarySwitch } from '@/components/contact-persons/contact-persons-test-utils';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { paymentTermApi } from '../payment-term/payment-term.api';
import { supplierApi } from './supplier.api';
import { SupplierCreatePage, SupplierEditPage } from './SupplierFormPage';
import { SupplierListPage } from './SupplierListPage';
import { SupplierViewPage } from './SupplierViewPage';

const NET_30 = { id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', name: 'Net 30' };

const ANIL = {
  id: '6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e',
  name: 'Anil Shah',
  designation: 'Sales',
  mobile: '9876543210',
  email: 'anil@shreesteel.in',
  isPrimary: true,
};
const SUNIL = {
  id: '8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a',
  name: 'Sunil Rane',
  designation: null,
  mobile: null,
  email: null,
  isPrimary: false,
};

const STEEL: SupplierDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'SUPP-0001',
  name: 'Shree Steel Traders',
  primaryContact: 'Anil Shah',
  contactPersons: [ANIL, SUNIL],
  mobile: '9876543210',
  email: 'anil@shreesteel.in',
  gstin: '27AAPFU0939F1ZV',
  paymentTerm: NET_30,
  address: {
    address: 'Plot 12, MIDC',
    city: 'Pune',
    stateCode: '27',
    pincode: '411019',
  },
  tdsPct: '0.00',
  openingBalance: '0.00',
  openingBalanceDate: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const BOLTS: SupplierDetail = {
  ...STEEL,
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  code: 'SUPP-0002',
  name: 'Bharat Bolts',
  primaryContact: null,
  contactPersons: [],
  mobile: null,
  email: null,
  gstin: null,
  paymentTerm: null,
  address: { address: null, city: 'Rajkot', stateCode: '24', pincode: null },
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
  // React marks text boundaries with <!-- -->; drop them so assertions read naturally.
  return html.replaceAll('<!-- -->', '');
}

const withList = (client: QueryClient) => {
  client.setQueryData(supplierApi.keys.list(toListQuery(defaultListState())), {
    items: [STEEL, BOLTS],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (supplier: SupplierDetail) => (client: QueryClient) => {
  client.setQueryData(supplierApi.keys.detail(supplier.id), supplier);
};

/**
 * The State select's trigger. Radix renders the chosen label only in the browser, so on the
 * server a chosen state shows as a trigger without `data-placeholder`.
 */
function stateTrigger(html: string): string {
  return /<button[^>]*id="address\.stateCode"[^>]*>/.exec(html)?.[0] ?? '';
}

describe('Supplier list page', () => {
  const routes: RouteObject[] = [{ path: '/masters/suppliers', element: <SupplierListPage /> }];

  it('renders code, name, city, mobile, GSTIN, payment term and status of each row', () => {
    const html = render('/masters/suppliers', session([], true), routes, withList);
    for (const header of ['Code', 'Name', 'City', 'Mobile', 'GSTIN', 'Payment term', 'Status']) {
      expect(html).toContain(header);
    }
    expect(html).toContain('SUPP-0001');
    expect(html).toContain('Shree Steel Traders');
    expect(html).toContain('Pune');
    expect(html).toContain('9876543210');
    expect(html).toContain('27AAPFU0939F1ZV');
    expect(html).toContain('Net 30');
    expect(html).toContain('Rajkot');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New supplier');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/masters/suppliers', session(['masters.supplier.view']), routes, withList);
    expect(html).toContain('Shree Steel Traders');
    expect(html).not.toContain('New supplier');
    expect(html).not.toContain('Export Excel');
  });

  it('shows loading rows before the first answer', () => {
    const html = render('/masters/suppliers', session([], true), routes);
    expect(html).toContain('data-slot="skeleton"');
  });
});

describe('Supplier view page', () => {
  const routes: RouteObject[] = [{ path: '/masters/suppliers/:id', element: <SupplierViewPage /> }];

  it('shows details, address with the state name, payment term, Edit and Deactivate', () => {
    const html = render(
      `/masters/suppliers/${STEEL.id}`,
      session(['masters.supplier.view', 'masters.supplier.edit', 'masters.supplier.deactivate']),
      routes,
      withRecord(STEEL),
    );
    expect(html).toContain('Shree Steel Traders');
    expect(html).toContain('Anil Shah');
    expect(html).toContain('anil@shreesteel.in');
    expect(html).toContain('Plot 12, MIDC');
    expect(html).toContain('27 — Maharashtra');
    expect(html).toContain('411019');
    expect(html).toContain('Net 30');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/suppliers/${STEEL.id}/edit"`);
    expect(html).toContain('Contact persons');
    expect(html).toContain('Sunil Rane');
    expect(html).toContain('>Primary<');
    expect(html).not.toContain('Add contact person');
  });

  it('links the people and offers Add contact person with the contact permissions', () => {
    const BACK = `%2Fmasters%2Fsuppliers%2F${STEEL.id}`;
    const html = render(
      `/masters/suppliers/${STEEL.id}`,
      session(['masters.supplier.view', 'crm.contact.view', 'crm.contact.create']),
      routes,
      withRecord(STEEL),
    );
    expect(html).toContain(`href="/masters/contact-persons/${ANIL.id}?returnTo=${BACK}"`);
    expect(html).toContain(
      `href="/masters/contact-persons/new?ownerType=SUPPLIER&amp;ownerId=${STEEL.id}&amp;returnTo=${BACK}"`,
    );
  });

  it('shows "—" for empty optional fields and neither action to a view-only user', () => {
    const html = render(
      `/masters/suppliers/${BOLTS.id}`,
      session(['masters.supplier.view']),
      routes,
      withRecord(BOLTS),
    );
    expect(html).toContain('Bharat Bolts');
    expect(html).toContain('24 — Gujarat');
    expect(html).toContain('—');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/suppliers/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Supplier form page', () => {
  it('prefills the suggested code and renders every section with Save / Cancel', () => {
    const routes: RouteObject[] = [
      { path: '/masters/suppliers/new', element: <SupplierCreatePage /> },
    ];
    const html = render('/masters/suppliers/new', session([], true), routes, (client) => {
      client.setQueryData(supplierApi.keys.nextCode, { code: 'SUPP-0003' });
    });
    expect(html).toContain('New supplier');
    expect(html).toContain('value="SUPP-0003"');
    for (const section of ['Details', 'Contact persons', 'Address', 'Payment term']) {
      expect(html).toContain(section);
    }
    for (const id of [
      'code',
      'name',
      'mobile',
      'email',
      'gstin',
      'address.address',
      'address.city',
      'address.stateCode',
      'address.pincode',
      'paymentTermId',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    // People are typed in the Contact persons table, not in one text field.
    expect(html).not.toContain('id="contactPerson"');
    expect(html).toContain('No contact persons yet.');
    expect(html).toContain('Add contact person');
    expect(html).toContain('Choose a state');
    expect(stateTrigger(html)).toContain(' data-placeholder=""');
    expect(html).toContain('Choose a payment term');
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/suppliers"');
  });

  it('waits for the suggested code before showing the create form', () => {
    const routes: RouteObject[] = [
      { path: '/masters/suppliers/new', element: <SupplierCreatePage /> },
    ];
    const html = render('/masters/suppliers/new', session([], true), routes);
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('id="code"');
  });

  it('opens the edit form with the saved values, a chosen state and the payment term by name', () => {
    const routes: RouteObject[] = [
      { path: '/masters/suppliers/:id/edit', element: <SupplierEditPage /> },
    ];
    const html = render(
      `/masters/suppliers/${STEEL.id}/edit`,
      session([], true),
      routes,
      (client) => {
        withRecord(STEEL)(client);
        client.setQueryData([...paymentTermApi.options.key, optionsQuery('', NET_30.id)], {
          items: [{ id: NET_30.id, code: null, name: NET_30.name, isActive: true }],
          truncated: false,
        });
      },
    );
    expect(html).toContain('Edit SUPP-0001');
    expect(html).toContain('value="Shree Steel Traders"');
    expect(html).toContain('value="9876543210"');
    expect(stateTrigger(html)).not.toBe('');
    expect(stateTrigger(html)).not.toContain(' data-placeholder=""');
    expect(html).toContain('Net 30');
    expect(html).toContain(`href="/masters/suppliers/${STEEL.id}"`);
    // One row per saved person, the primary switched on.
    expect(personCell(html, 0, 'name')).toContain('value="Anil Shah"');
    expect(personCell(html, 0, 'designation')).toContain('value="Sales"');
    expect(personCell(html, 1, 'name')).toContain('value="Sunil Rane"');
    expect(personCell(html, 2, 'name')).toBe('');
    expect(primarySwitch(html, 1)).toContain('aria-checked="true"');
    expect(primarySwitch(html, 2)).toContain('aria-checked="false"');
    expect(html).toContain('aria-label="Remove person 2"');
  });
});

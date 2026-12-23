/**
 * Smoke test of the customer screens without a browser (same style as the UOM reference): pages
 * rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { CustomerDetail, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { personCell, primarySwitch } from '@/components/contact-persons/contact-persons-test-utils';
import { SessionContext } from '@/core/auth/session-context';
import { customerApi } from './customer.api';
import { CustomerCreatePage, CustomerEditPage } from './CustomerFormPage';
import { CustomerListPage } from './CustomerListPage';
import { CustomerViewPage } from './CustomerViewPage';

const AMIT_SHAH = {
  id: '6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e',
  name: 'Amit Shah',
  designation: 'Owner',
  mobile: '9876543210',
  email: 'amit@shree.in',
  isPrimary: true,
};
const NEHA_JOSHI = {
  id: '8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a',
  name: 'Neha Joshi',
  designation: null,
  mobile: null,
  email: null,
  isPrimary: false,
};

const SHREE: CustomerDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'CUS-0001',
  name: 'Shree Traders',
  primaryContact: 'Amit Shah',
  contactPersons: [AMIT_SHAH, NEHA_JOSHI],
  mobile: '9876543210',
  email: 'amit@shree.in',
  gstin: '27AAAPL1234C1Z5',
  billing: { address: '12 MG Road', city: 'Pune', stateCode: '27', pincode: '411001' },
  shippingSameAsBilling: true,
  shipping: null,
  paymentTerm: { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', name: 'Net 30' },
  openingBalance: '0.00',
  openingBalanceDate: null,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const GANESH: CustomerDetail = {
  ...SHREE,
  id: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
  code: 'CUS-0002',
  name: 'Ganesh Steels',
  primaryContact: null,
  contactPersons: [],
  gstin: null,
  billing: { address: null, city: 'Surat', stateCode: '24', pincode: null },
  shippingSameAsBilling: false,
  shipping: { address: 'Plot 4, GIDC', city: 'Vapi', stateCode: '24', pincode: '396195' },
  paymentTerm: null,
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
  client.setQueryData(customerApi.keys.list(toListQuery(defaultListState())), {
    items: [SHREE, GANESH],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

describe('customer list page', () => {
  const routes: RouteObject[] = [{ path: '/masters/customers', element: <CustomerListPage /> }];

  it('renders the columns and rows from the server answer', () => {
    const html = render('/masters/customers', session([], true), routes, withList);
    for (const header of [
      'Code',
      'Name',
      'Primary contact',
      'City',
      'Mobile',
      'GSTIN',
      'Payment term',
      'Status',
    ]) {
      expect(html).toContain(header);
    }
    expect(html).toContain('Shree Traders');
    expect(html).toContain('Amit Shah');
    expect(html).toContain('Pune');
    expect(html).toContain('27AAAPL1234C1Z5');
    expect(html).toContain('Net 30');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('New customer');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/masters/customers', session(['masters.customer.view']), routes, withList);
    expect(html).toContain('Shree Traders');
    expect(html).not.toContain('New customer');
    expect(html).not.toContain('Export Excel');
  });
});

describe('customer view page', () => {
  const routes: RouteObject[] = [{ path: '/masters/customers/:id', element: <CustomerViewPage /> }];
  const withRecord = (customer: CustomerDetail) => (client: QueryClient) => {
    client.setQueryData(customerApi.keys.detail(customer.id), customer);
  };

  it('shows details, billing, "same as billing" shipping and the term, with both actions', () => {
    const html = render(
      `/masters/customers/${SHREE.id}`,
      session(['masters.customer.view', 'masters.customer.edit', 'masters.customer.deactivate']),
      routes,
      withRecord(SHREE),
    );
    expect(html).toContain('Shree Traders');
    expect(html).toContain('27 — Maharashtra');
    expect(html).toContain('Same as billing address');
    expect(html).toContain('Net 30');
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/customers/${SHREE.id}/edit"`);
    // The people card, read-only: names as text without the contact permissions, Primary marked.
    expect(html).toContain('Contact persons');
    expect(html).toContain('Amit Shah');
    expect(html).toContain('Owner');
    expect(html).toContain('Neha Joshi');
    expect(html).toContain('>Primary<');
    expect(html).not.toContain(`href="/masters/contact-persons/${AMIT_SHAH.id}`);
    expect(html).not.toContain('Add contact person');
  });

  it('links each person and offers Add contact person with the contact permissions', () => {
    const BACK = `%2Fmasters%2Fcustomers%2F${SHREE.id}`;
    const html = render(
      `/masters/customers/${SHREE.id}`,
      session(['masters.customer.view', 'crm.contact.view', 'crm.contact.create']),
      routes,
      withRecord(SHREE),
    );
    expect(html).toContain(`href="/masters/contact-persons/${AMIT_SHAH.id}?returnTo=${BACK}"`);
    expect(html).toContain(`href="/masters/contact-persons/${NEHA_JOSHI.id}?returnTo=${BACK}"`);
    expect(html).toContain('Add contact person');
    expect(html).toContain(
      `href="/masters/contact-persons/new?ownerType=CUSTOMER&amp;ownerId=${SHREE.id}&amp;returnTo=${BACK}"`,
    );
  });

  it('says so when the customer has no contact persons', () => {
    const html = render(
      `/masters/customers/${GANESH.id}`,
      session(['masters.customer.view']),
      routes,
      withRecord(GANESH),
    );
    expect(html).toContain('No contact persons.');
  });

  it('shows a separate shipping address, and neither action to a view-only user', () => {
    const html = render(
      `/masters/customers/${GANESH.id}`,
      session(['masters.customer.view']),
      routes,
      withRecord(GANESH),
    );
    expect(html).toContain('Plot 4, GIDC');
    expect(html).toContain('Vapi');
    expect(html).toContain('24 — Gujarat');
    expect(html).not.toContain('Same as billing address');
    expect(html).not.toContain('Activate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/customers/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('customer form page', () => {
  it('waits for the suggested code, then prefills it on the create form', () => {
    const routes: RouteObject[] = [
      { path: '/masters/customers/new', element: <CustomerCreatePage /> },
    ];
    expect(render('/masters/customers/new', session([], true), routes)).toContain(
      'aria-label="Loading"',
    );

    const html = render('/masters/customers/new', session([], true), routes, (client) => {
      client.setQueryData(customerApi.keys.nextCode, { code: 'CUS-0003' });
    });
    expect(html).toContain('New customer');
    expect(html).toContain('value="CUS-0003"');
    for (const id of ['code', 'name', 'mobile', 'email', 'gstin']) {
      expect(html).toContain(`id="${id}"`);
    }
    // The old single "Contact person" text field is gone: people are typed in the table.
    expect(html).not.toContain('id="contactPerson"');
    expect(html).toContain('Contact persons');
    expect(html).toContain('No contact persons yet.');
    expect(html).toContain('Add contact person');
    expect(personCell(html, 0, 'name')).toBe('');
    expect(html).toContain('id="billing.city"');
    expect(html).toContain('id="billing.stateCode"');
    expect(html).toContain('Same as billing');
    // Shipping fields stay hidden while "Same as billing" is on.
    expect(html).not.toContain('id="shipping.city"');
    expect(html).toContain('id="paymentTermId"');
    expect(html).toContain('Save');
    expect(html).toContain('href="/masters/customers"');
  });

  it('opens the edit form with the shipping fields when shipping differs', () => {
    const routes: RouteObject[] = [
      { path: '/masters/customers/:id/edit', element: <CustomerEditPage /> },
    ];
    const html = render(
      `/masters/customers/${GANESH.id}/edit`,
      session([], true),
      routes,
      (client) => {
        client.setQueryData(customerApi.keys.detail(GANESH.id), GANESH);
      },
    );
    expect(html).toContain('Edit CUS-0002');
    expect(html).toContain('value="Ganesh Steels"');
    expect(html).toContain('id="shipping.city"');
    expect(html).toContain('value="Vapi"');
    expect(html).toContain(`href="/masters/customers/${GANESH.id}"`);
  });

  it('opens the edit form with one table row per saved person, the primary switched on', () => {
    const routes: RouteObject[] = [
      { path: '/masters/customers/:id/edit', element: <CustomerEditPage /> },
    ];
    const html = render(
      `/masters/customers/${SHREE.id}/edit`,
      session([], true),
      routes,
      (client) => {
        client.setQueryData(customerApi.keys.detail(SHREE.id), SHREE);
      },
    );
    expect(personCell(html, 0, 'name')).toContain('value="Amit Shah"');
    expect(personCell(html, 0, 'designation')).toContain('value="Owner"');
    expect(personCell(html, 0, 'mobile')).toContain('value="9876543210"');
    expect(personCell(html, 0, 'email')).toContain('value="amit@shree.in"');
    expect(personCell(html, 1, 'name')).toContain('value="Neha Joshi"');
    expect(personCell(html, 1, 'designation')).toContain('value=""');
    expect(personCell(html, 2, 'name')).toBe('');
    expect(primarySwitch(html, 1)).toContain('aria-checked="true"');
    expect(primarySwitch(html, 2)).toContain('aria-checked="false"');
    expect(html).toContain('aria-label="Remove person 1"');
    expect(html).toContain('aria-label="Remove person 2"');
    expect(html).not.toContain('No contact persons yet.');
    expect(html).toContain('Add contact person');
  });
});

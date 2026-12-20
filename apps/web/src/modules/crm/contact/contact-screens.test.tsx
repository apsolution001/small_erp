/**
 * Smoke test of the Contact screens without a browser (same style as `uom-screens.test.tsx`):
 * pages rendered to HTML with react-dom/server, the query cache pre-filled. Plus the pure helpers
 * of the customer filter and the form.
 */
import type { Contact, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  contactApi,
  contactPaths,
  readOwnerParams,
  withOwnerParams,
  withOwnerQuery,
} from './contact.api';
import { emptyContactValues, toContactFormValues, toContactRequest } from './contact-form';
import { ContactCreatePage, ContactEditPage } from './ContactFormPage';
import { ContactListPage } from './ContactListPage';
import { ContactViewPage } from './ContactViewPage';

const ACME = {
  id: '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d',
  code: 'CUS-0001',
  name: 'Acme Traders',
};

const ACME_OWNER = { type: 'CUSTOMER', ...ACME } as const;
const ACME_FILTER = { ownerType: 'CUSTOMER', ownerId: ACME.id } as const;

const PRIYA: Contact = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  owner: ACME_OWNER,
  name: 'Priya Shah',
  designation: 'Purchase manager',
  mobile: '9876543210',
  email: 'priya@acme.in',
  isPrimary: true,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const AMIT: Contact = {
  ...PRIYA,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  name: 'Amit Rao',
  designation: null,
  mobile: null,
  email: null,
  isPrimary: false,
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
  client.setQueryData(contactApi.keys.list(toListQuery(defaultListState())), {
    items: [PRIYA, AMIT],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withAcmeOption = (client: QueryClient) => {
  client.setQueryData([...customerApi.options.key, optionsQuery('', ACME.id)], {
    items: [{ ...ACME, isActive: true }],
    truncated: false,
  });
};

describe('Contact list page', () => {
  const routes: RouteObject[] = [{ path: '/crm/contacts', element: <ContactListPage /> }];

  it('renders the rows with customer, designation, Primary badge and status', () => {
    const html = render('/crm/contacts', session([], true), routes, withList);
    expect(html).toContain('Priya Shah');
    expect(html).toContain('Acme Traders');
    expect(html).toContain('Purchase manager');
    expect(html).toContain('9876543210');
    expect(html).toContain('priya@acme.in');
    expect(html).toContain('>Primary<');
    expect(html).toContain('Inactive');
    expect(html).toContain('2 records');
    expect(html).toContain('All customers');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('New contact');
    expect(html).toContain('Export CSV');
  });

  it('reads the customer filter from the URL, asks the API for it and prefills New', () => {
    const url = `/crm/contacts?customerId=${ACME.id}`;
    const html = render(url, session([], true), routes, (client) => {
      client.setQueryData(
        contactApi.keys.list(withOwnerQuery(toListQuery(defaultListState()), ACME_FILTER)),
        { items: [PRIYA], total: 1, page: 1, pageSize: 50 },
      );
      withAcmeOption(client);
    });
    expect(html).toContain('Priya Shah');
    expect(html).not.toContain('Amit Rao');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain(`href="/crm/contacts/new?customerId=${ACME.id}"`);
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/crm/contacts', session(['crm.contact.view']), routes, withList);
    expect(html).toContain('Priya Shah');
    expect(html).not.toContain('New contact');
    expect(html).not.toContain('Export CSV');
  });
});

describe('Contact view page', () => {
  const routes: RouteObject[] = [{ path: '/crm/contacts/:id', element: <ContactViewPage /> }];
  const withRecord = (client: QueryClient) => {
    client.setQueryData(contactApi.keys.detail(PRIYA.id), PRIYA);
  };

  it('shows the fields, the customer linked, with Edit and Deactivate', () => {
    const html = render(
      `/crm/contacts/${PRIYA.id}`,
      session([
        'crm.contact.view',
        'crm.contact.edit',
        'crm.contact.deactivate',
        'masters.customer.view',
      ]),
      routes,
      withRecord,
    );
    expect(html).toContain('Priya Shah');
    expect(html).toContain('Purchase manager');
    expect(html).toContain('Primary');
    expect(html).toContain(`href="/masters/customers/${ACME.id}"`);
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/crm/contacts/${PRIYA.id}/edit"`);
  });

  it('shows no action and no customer link to a contacts-only viewer', () => {
    const html = render(
      `/crm/contacts/${PRIYA.id}`,
      session(['crm.contact.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).not.toContain('/masters/customers/');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/crm/contacts/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Contact form page', () => {
  it('opens New with every field, the primary hint and the customer from the URL', () => {
    const routes: RouteObject[] = [{ path: '/crm/contacts/new', element: <ContactCreatePage /> }];
    const html = render(
      `/crm/contacts/new?customerId=${ACME.id}`,
      session([], true),
      routes,
      withAcmeOption,
    );
    expect(html).toContain('New contact');
    for (const id of ['customerId', 'name', 'designation', 'mobile', 'email', 'isPrimary']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain('Saving makes this the customer&#x27;s only primary contact.');
    expect(html).toContain('href="/crm/contacts"');
  });

  it('opens New without a customer when the URL has none (or a bad one)', () => {
    const routes: RouteObject[] = [{ path: '/crm/contacts/new', element: <ContactCreatePage /> }];
    const html = render('/crm/contacts/new?customerId=nope', session([], true), routes);
    expect(html).toContain('Choose a customer');
  });

  it('opens Edit with the saved values', () => {
    const routes: RouteObject[] = [
      { path: '/crm/contacts/:id/edit', element: <ContactEditPage /> },
    ];
    const html = render(`/crm/contacts/${PRIYA.id}/edit`, session([], true), routes, (client) => {
      client.setQueryData(contactApi.keys.detail(PRIYA.id), PRIYA);
      withAcmeOption(client);
    });
    expect(html).toContain('Edit Priya Shah');
    expect(html).toContain('value="Priya Shah"');
    expect(html).toContain('value="Purchase manager"');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain(`href="/crm/contacts/${PRIYA.id}"`);
  });
});

const NO_FILTER = { ownerType: null, ownerId: null };

describe('owner filter helpers', () => {
  it('reads only a valid type and id from the URL', () => {
    const url = `ownerType=CUSTOMER&ownerId=${ACME.id}`;
    expect(readOwnerParams(new URLSearchParams(url))).toEqual(ACME_FILTER);
    expect(
      readOwnerParams(new URLSearchParams('ownerType=CUSTOMER&ownerId=abc')).ownerId,
    ).toBeNull();
    expect(readOwnerParams(new URLSearchParams())).toEqual(NO_FILTER);
  });

  it('sets and clears the filter, keeps other params and goes back to page 1', () => {
    const set = withOwnerParams(new URLSearchParams('page=3&q=pri'), ACME_FILTER);
    expect(set.get('ownerId')).toBe(ACME.id);
    expect(set.get('q')).toBe('pri');
    expect(set.has('page')).toBe(false);
    expect(withOwnerParams(set, NO_FILTER).has('ownerId')).toBe(false);
  });

  it('adds the owner to the API query only when filtered', () => {
    expect(withOwnerQuery({ page: 1 }, NO_FILTER)).toEqual({ page: 1 });
    expect(withOwnerQuery({ page: 1 }, ACME_FILTER)).toEqual({ page: 1, ...ACME_FILTER });
  });

  it('builds the New link with the owner chosen', () => {
    expect(contactPaths.createFor('CUSTOMER', ACME.id)).toBe(
      `/crm/contacts/new?ownerType=CUSTOMER&ownerId=${ACME.id}`,
    );
  });
});

describe('contact form values', () => {
  it('starts empty, with the given owner', () => {
    expect(emptyContactValues(NO_FILTER).ownerId).toBe('');
    expect(emptyContactValues(ACME_FILTER).ownerId).toBe(ACME.id);
    expect(emptyContactValues(NO_FILTER).isPrimary).toBe(false);
  });

  it('round-trips a saved contact, nulls as empty text', () => {
    const values = toContactFormValues(AMIT);
    expect(values).toEqual({
      ownerType: 'CUSTOMER',
      ownerId: ACME.id,
      name: 'Amit Rao',
      designation: '',
      mobile: '',
      email: '',
      isPrimary: false,
    });
    expect(toContactRequest(values)).toEqual(values);
  });
});

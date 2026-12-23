/**
 * Smoke test of the CRM → Contact persons screens without a browser (same style as
 * `uom-screens.test.tsx`): pages rendered to HTML with react-dom/server, the query cache
 * pre-filled. A person belongs to a customer, supplier or lead ("Belongs to"). Plus the pure
 * helpers of the owner filter, the owners and the form.
 */
import type { Contact, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { tagWith } from '@/components/contact-persons/contact-persons-test-utils';
import { defaultListState, toListQuery } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { leadApi } from '../lead/lead.api';
import {
  contactApi,
  contactPaths,
  readOwnerParams,
  withOwnerParams,
  withOwnerQuery,
} from './contact.api';
import { emptyContactValues, toContactFormValues, toContactRequest } from './contact-form';
import { isContactOwnerType, ownerLabel, ownerTypeLabel } from './contact-owners';
import { ContactCreatePage, ContactEditPage } from './ContactFormPage';
import { ContactListPage } from './ContactListPage';
import { ContactViewPage } from './ContactViewPage';

const ACME = {
  id: '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d',
  code: 'CUS-0001',
  name: 'Acme Traders',
};
const ZOYA = { id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e', name: 'Zoya Khan' };

const ACME_OWNER = { type: 'CUSTOMER', ...ACME } as const;
const ZOYA_OWNER = { type: 'LEAD', id: ZOYA.id, code: null, name: ZOYA.name } as const;
const ACME_FILTER = { ownerType: 'CUSTOMER', ownerId: ACME.id } as const;
const ZOYA_FILTER = { ownerType: 'LEAD', ownerId: ZOYA.id } as const;
const NO_FILTER = { ownerType: null, ownerId: null };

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
const IMRAN: Contact = {
  ...PRIYA,
  id: '1f2e3d4c-5b6a-4798-8a6b-5c4d3e2f1a0b',
  owner: ZOYA_OWNER,
  name: 'Imran Ali',
  designation: 'Partner',
  isPrimary: false,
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

const page = (items: Contact[]) => ({ items, total: items.length, page: 1, pageSize: 50 });

const withList = (client: QueryClient) => {
  client.setQueryData(
    contactApi.keys.list(toListQuery(defaultListState())),
    page([PRIYA, AMIT, IMRAN]),
  );
};

const withAcmeOption = (client: QueryClient) => {
  client.setQueryData([...customerApi.options.key, optionsQuery('', ACME.id)], {
    items: [{ ...ACME, isActive: true }],
    truncated: false,
  });
};

const withZoyaOption = (client: QueryClient) => {
  client.setQueryData([...leadApi.options.key, optionsQuery('', ZOYA.id)], {
    items: [{ id: ZOYA.id, code: null, name: ZOYA.name, isActive: true }],
    truncated: false,
  });
};

describe('Contact persons list page', () => {
  const routes: RouteObject[] = [
    { path: '/masters/contact-persons', element: <ContactListPage /> },
  ];

  it('renders the rows with who they belong to, designation, Primary badge and status', () => {
    const html = render('/masters/contact-persons', session([], true), routes, withList);
    expect(html).toContain('Contact persons');
    expect(html).toContain('Belongs to');
    expect(html).toContain('Priya Shah');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain('>Customer<');
    // A lead has no code: just the person's name, with the Lead badge.
    expect(html).toContain('Imran Ali');
    expect(html).toContain('>Lead<');
    expect(html).toContain('Zoya Khan');
    expect(html).toContain('Purchase manager');
    expect(html).toContain('9876543210');
    expect(html).toContain('priya@acme.in');
    expect(html).toContain('>Primary<');
    expect(html).toContain('Inactive');
    expect(html).toContain('3 records');
    expect(html).toContain('aria-label="Belongs to"');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('New contact person');
    expect(html).toContain(`href="${contactPaths.create}"`);
    expect(html).toContain('Export Excel');
  });

  it('reads ?ownerType=&ownerId= from the URL, asks the API for it and prefills New', () => {
    const url = `/masters/contact-persons?ownerType=CUSTOMER&ownerId=${ACME.id}`;
    const html = render(url, session([], true), routes, (client) => {
      client.setQueryData(
        contactApi.keys.list(withOwnerQuery(toListQuery(defaultListState()), ACME_FILTER)),
        page([PRIYA]),
      );
      withAcmeOption(client);
    });
    expect(html).toContain('Priya Shah');
    expect(html).not.toContain('Amit Rao');
    expect(html).not.toContain('Imran Ali');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain(
      `href="/masters/contact-persons/new?ownerType=CUSTOMER&amp;ownerId=${ACME.id}"`,
    );
  });

  it('filters by a type alone: every lead’s people, New prefilled with the type', () => {
    const filter = { ownerType: 'LEAD', ownerId: null } as const;
    const html = render(
      '/masters/contact-persons?ownerType=LEAD',
      session([], true),
      routes,
      (client) => {
        client.setQueryData(
          contactApi.keys.list(withOwnerQuery(toListQuery(defaultListState()), filter)),
          page([IMRAN]),
        );
      },
    );
    expect(html).toContain('Imran Ali');
    expect(html).not.toContain('Priya Shah');
    expect(html).toContain('Every lead');
    expect(html).toContain('href="/masters/contact-persons/new?ownerType=LEAD"');
  });

  it('hides New and Export without their permissions', () => {
    const html = render(
      '/masters/contact-persons',
      session(['crm.contact.view']),
      routes,
      withList,
    );
    expect(html).toContain('Priya Shah');
    expect(html).not.toContain('New contact person');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Contact person view page', () => {
  const routes: RouteObject[] = [
    { path: '/masters/contact-persons/:id', element: <ContactViewPage /> },
  ];
  const withRecord = (contact: Contact) => (client: QueryClient) => {
    client.setQueryData(contactApi.keys.detail(contact.id), contact);
  };

  it('shows the fields and who it belongs to (linked), with Edit and Deactivate', () => {
    const html = render(
      `/masters/contact-persons/${PRIYA.id}`,
      session([
        'crm.contact.view',
        'crm.contact.edit',
        'crm.contact.deactivate',
        'masters.customer.view',
      ]),
      routes,
      withRecord(PRIYA),
    );
    expect(html).toContain('Priya Shah');
    expect(html).toContain('Customer: Acme Traders');
    expect(html).toContain('Belongs to (Customer)');
    expect(html).toContain('Purchase manager');
    expect(html).toContain('Primary contact person');
    expect(html).toContain(`href="/masters/customers/${ACME.id}"`);
    expect(html).toContain('Deactivate');
    expect(html).toContain(`href="/masters/contact-persons/${PRIYA.id}/edit"`);
  });

  it('shows no action and no owner link to a contacts-only viewer', () => {
    const html = render(
      `/masters/contact-persons/${PRIYA.id}`,
      session(['crm.contact.view']),
      routes,
      withRecord(PRIYA),
    );
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).not.toContain('/masters/customers/');
    expect(html).not.toContain('Deactivate');
    expect(html).not.toContain('/edit');
  });

  it('a lead’s person: belongs to the lead (linked with lead view), no Primary row', () => {
    const html = render(
      `/masters/contact-persons/${IMRAN.id}`,
      session(['crm.contact.view', 'crm.lead.view']),
      routes,
      withRecord(IMRAN),
    );
    expect(html).toContain('Imran Ali');
    expect(html).toContain('Belongs to (Lead)');
    expect(html).toContain(`href="/crm/leads/${ZOYA.id}"`);
    expect(html).toContain('Zoya Khan');
    expect(html).not.toContain('Primary contact person');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    const html = render('/masters/contact-persons/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Contact person form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/masters/contact-persons/new', element: <ContactCreatePage /> },
  ];
  const editRoutes: RouteObject[] = [
    { path: '/masters/contact-persons/:id/edit', element: <ContactEditPage /> },
  ];
  const ownerTypeTrigger = (html: string) => tagWith(html, 'id="ownerType"');

  it('opens New with every field, the primary hint and the owner from ?ownerType=&ownerId=', () => {
    const html = render(
      `/masters/contact-persons/new?ownerType=CUSTOMER&ownerId=${ACME.id}`,
      session([], true),
      createRoutes,
      withAcmeOption,
    );
    expect(html).toContain('New contact person');
    expect(html).toContain('Belongs to');
    for (const id of [
      'ownerType',
      'ownerId',
      'name',
      'designation',
      'mobile',
      'email',
      'isPrimary',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    // The type is chosen (no placeholder) and the customer shown by its label.
    expect(ownerTypeTrigger(html)).not.toBe('');
    expect(ownerTypeTrigger(html)).not.toContain(' data-placeholder=""');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(html).toContain(
      'Saving makes this the only primary contact person of its customer or supplier.',
    );
    expect(html).toContain('href="/masters/contact-persons"');
  });

  it('opens New with no owner: the type first, no owner dropdown until one is chosen', () => {
    const html = render('/masters/contact-persons/new', session([], true), createRoutes);
    expect(ownerTypeTrigger(html)).toContain(' data-placeholder=""');
    expect(html).toContain('Customer, supplier or lead');
    expect(html).not.toContain('id="ownerId"');
    expect(html).toContain('id="isPrimary"');
  });

  it('ignores a malformed type or id in the URL', () => {
    const badType = render(
      `/masters/contact-persons/new?ownerType=PARTNER&ownerId=${ACME.id}`,
      session([], true),
      createRoutes,
    );
    expect(ownerTypeTrigger(badType)).toContain(' data-placeholder=""');
    expect(badType).not.toContain('id="ownerId"');

    const badId = render(
      '/masters/contact-persons/new?ownerType=SUPPLIER&ownerId=nope',
      session([], true),
      createRoutes,
    );
    expect(badId).toContain('id="ownerId"');
    expect(badId).toContain('Choose a supplier');
  });

  it('a lead owner: its dropdown, and no Primary switch (a lead’s people are never primary)', () => {
    const html = render(
      `/masters/contact-persons/new?ownerType=LEAD&ownerId=${ZOYA.id}`,
      session([], true),
      createRoutes,
      withZoyaOption,
    );
    expect(html).toContain('id="ownerId"');
    expect(html).toContain('Zoya Khan');
    expect(html).not.toContain('id="isPrimary"');
    expect(html).not.toContain('Primary contact person');
  });

  it('opens Edit with the saved values', () => {
    const html = render(
      `/masters/contact-persons/${PRIYA.id}/edit`,
      session([], true),
      editRoutes,
      (client) => {
        client.setQueryData(contactApi.keys.detail(PRIYA.id), PRIYA);
        withAcmeOption(client);
      },
    );
    expect(html).toContain('Edit Priya Shah');
    expect(html).toContain('value="Priya Shah"');
    expect(html).toContain('value="Purchase manager"');
    expect(html).toContain('CUS-0001 — Acme Traders');
    expect(tagWith(html, 'id="isPrimary"')).toContain('aria-checked="true"');
    expect(html).toContain(`href="/masters/contact-persons/${PRIYA.id}"`);
  });

  it('opens Edit of a lead’s person without the Primary switch', () => {
    const html = render(
      `/masters/contact-persons/${IMRAN.id}/edit`,
      session([], true),
      editRoutes,
      (client) => {
        client.setQueryData(contactApi.keys.detail(IMRAN.id), IMRAN);
        withZoyaOption(client);
      },
    );
    expect(html).toContain('Edit Imran Ali');
    expect(html).toContain('value="Partner"');
    expect(html).toContain('Zoya Khan');
    expect(html).not.toContain('id="isPrimary"');
  });
});

describe('owner filter helpers', () => {
  it('reads only a valid type and id from the URL', () => {
    const url = `ownerType=CUSTOMER&ownerId=${ACME.id}`;
    expect(readOwnerParams(new URLSearchParams(url))).toEqual(ACME_FILTER);
    expect(
      readOwnerParams(new URLSearchParams('ownerType=CUSTOMER&ownerId=abc')).ownerId,
    ).toBeNull();
    expect(readOwnerParams(new URLSearchParams(`ownerType=PARTNER&ownerId=${ACME.id}`))).toEqual(
      NO_FILTER,
    );
    // An id without a type can't be shown: ignored.
    expect(readOwnerParams(new URLSearchParams(`ownerId=${ACME.id}`))).toEqual(NO_FILTER);
    // The former customer-only param means nothing now.
    expect(readOwnerParams(new URLSearchParams(`customerId=${ACME.id}`))).toEqual(NO_FILTER);
    expect(readOwnerParams(new URLSearchParams())).toEqual(NO_FILTER);
  });

  it('sets and clears the filter, keeps other params and goes back to page 1', () => {
    const set = withOwnerParams(new URLSearchParams('page=3&q=pri'), ACME_FILTER);
    expect(set.get('ownerType')).toBe('CUSTOMER');
    expect(set.get('ownerId')).toBe(ACME.id);
    expect(set.get('q')).toBe('pri');
    expect(set.has('page')).toBe(false);
    // Another type clears the owner of the old type.
    const retyped = withOwnerParams(set, { ownerType: 'SUPPLIER', ownerId: null });
    expect(retyped.get('ownerType')).toBe('SUPPLIER');
    expect(retyped.has('ownerId')).toBe(false);
    const cleared = withOwnerParams(set, NO_FILTER);
    expect(cleared.has('ownerType')).toBe(false);
    expect(cleared.has('ownerId')).toBe(false);
  });

  it('adds the owner to the API query only when filtered', () => {
    expect(withOwnerQuery({ page: 1 }, NO_FILTER)).toEqual({ page: 1 });
    expect(withOwnerQuery({ page: 1 }, ACME_FILTER)).toEqual({ page: 1, ...ACME_FILTER });
    expect(withOwnerQuery({ page: 1 }, { ownerType: 'LEAD', ownerId: null })).toEqual({
      page: 1,
      ownerType: 'LEAD',
    });
  });

  it('builds the New link with the owner chosen', () => {
    expect(contactPaths.createFor('CUSTOMER', ACME.id)).toBe(
      `/masters/contact-persons/new?ownerType=CUSTOMER&ownerId=${ACME.id}`,
    );
    expect(contactPaths.createFor('LEAD', null)).toBe(
      '/masters/contact-persons/new?ownerType=LEAD',
    );
  });
});

describe('contact owners', () => {
  it('knows the three owner types from the backend list, and nothing else', () => {
    expect(['CUSTOMER', 'SUPPLIER', 'LEAD'].every(isContactOwnerType)).toBe(true);
    expect(isContactOwnerType('PARTNER')).toBe(false);
    expect(isContactOwnerType('')).toBe(false);
    expect(ownerTypeLabel('SUPPLIER')).toBe('Supplier');
  });

  it('labels a customer / supplier by code and name, a lead by its name only', () => {
    expect(ownerLabel(ACME_OWNER)).toBe('CUS-0001 — Acme Traders');
    expect(ownerLabel(ZOYA_OWNER)).toBe('Zoya Khan');
  });
});

describe('contact form values', () => {
  it('starts empty, with the given owner', () => {
    expect(emptyContactValues(NO_FILTER)).toMatchObject({ ownerType: '', ownerId: '' });
    expect(emptyContactValues(ACME_FILTER)).toMatchObject(ACME_FILTER);
    expect(emptyContactValues(ZOYA_FILTER)).toMatchObject(ZOYA_FILTER);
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

  it('never sends a lead’s person as primary', () => {
    const values = { ...toContactFormValues(IMRAN), isPrimary: true };
    expect(toContactRequest(values).isPrimary).toBe(false);
    const customerValues = { ...toContactFormValues(AMIT), isPrimary: true };
    expect(toContactRequest(customerValues).isPrimary).toBe(true);
  });
});

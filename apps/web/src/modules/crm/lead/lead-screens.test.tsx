/**
 * Smoke test of the lead screens without a browser (same style as the master screens): pages
 * rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { FollowUp, LeadDetail, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { personCell, primarySwitch } from '@/components/contact-persons/contact-persons-test-utils';
import { defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { followUpApi } from '../follow-up/follow-up.api';
import { leadApi } from './lead.api';
import { LeadConvertPage } from './LeadConvertPage';
import { LeadCreatePage, LeadEditPage } from './LeadFormPage';
import { LeadListPage } from './LeadListPage';
import { LeadViewPage } from './LeadViewPage';
import { toWorkListQuery } from './work-list';

const ME = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const SEEMA = {
  id: '6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e',
  name: 'Seema Shah',
  designation: 'Accounts',
  mobile: '9123456780',
  email: 'seema@shree.in',
  isPrimary: false,
};
const AMIT: LeadDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  personName: 'Amit Shah',
  companyName: 'Shree Traders',
  mobile: '9876543210',
  email: 'amit@shree.in',
  source: 'REFERRAL',
  status: 'QUALIFIED',
  assignedTo: { id: ME, name: 'Ravi Kumar' },
  notes: 'Wants 2 tonnes a month',
  convertedCustomer: null,
  contactPersons: [SEEMA],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const NEHA: LeadDetail = {
  ...AMIT,
  contactPersons: [],
  id: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
  personName: 'Neha Patel',
  companyName: null,
  source: 'WEBSITE',
  status: 'CONVERTED',
  assignedTo: null,
  convertedCustomer: {
    id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
    code: 'CUS-0009',
    name: 'Neha Patel',
  },
};
const CALL: FollowUp = {
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  type: 'CALL',
  lead: { id: AMIT.id, personName: AMIT.personName },
  customer: null,
  dueAt: '2026-12-10T05:00:00.000Z',
  assignedTo: { id: ME, name: 'Ravi Kumar' },
  notes: null,
  status: 'DONE',
  outcome: 'Sent the quote',
  completedAt: '2026-12-10T05:30:00.000Z',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-10T05:30:00.000Z',
};

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: {
      id: ME,
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword: false,
    },
    company: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: {
      id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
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

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 50 });

describe('lead list page', () => {
  const routes: RouteObject[] = [{ path: '/crm/leads', element: <LeadListPage /> }];
  const withList = (client: QueryClient) => {
    client.setQueryData(leadApi.keys.list(toWorkListQuery(defaultListState())), page([AMIT, NEHA]));
  };

  it('renders columns, rows, the CRM filters and no Active / Inactive filter', () => {
    const html = render('/crm/leads', session([], true), routes, withList);
    for (const header of [
      'Person',
      'Company',
      'Mobile',
      'Source',
      'Status',
      'Assigned to',
      'Created',
    ]) {
      expect(html).toContain(header);
    }
    expect(html).toContain('Amit Shah');
    expect(html).toContain('Referral');
    expect(html).toContain('Qualified');
    expect(html).toContain('Converted');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('aria-label="Source"');
    expect(html).toContain('Assigned to anyone');
    expect(html).not.toContain('>Active<');
    expect(html).toContain('2 records');
    expect(html).toContain('New lead');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/crm/leads', session(['crm.lead.view']), routes, withList);
    expect(html).toContain('Amit Shah');
    expect(html).not.toContain('New lead');
    expect(html).not.toContain('Export Excel');
  });
});

describe('lead view page', () => {
  const routes: RouteObject[] = [{ path: '/crm/leads/:id', element: <LeadViewPage /> }];
  const withLead = (lead: LeadDetail) => (client: QueryClient) => {
    client.setQueryData(leadApi.keys.detail(lead.id), lead);
    client.setQueryData(
      followUpApi.keys.list(toWorkListQuery(defaultListState(), { leadId: lead.id })),
      page(lead.id === AMIT.id ? [CALL] : []),
    );
  };

  it('shows details, follow-ups, Edit and Convert with every permission', () => {
    const html = render(`/crm/leads/${AMIT.id}`, session([], true), routes, withLead(AMIT));
    expect(html).toContain('Shree Traders');
    expect(html).toContain('Wants 2 tonnes a month');
    expect(html).toContain(`href="/crm/leads/${AMIT.id}/edit"`);
    expect(html).toContain(`href="/crm/leads/${AMIT.id}/convert"`);
    expect(html).toContain('Activities');
    expect(html).toContain('10 Dec 2026, 10:30');
    expect(html).toContain(
      `href="/crm/activities/new?leadId=${AMIT.id}&amp;returnTo=%2Fcrm%2Fleads%2F${AMIT.id}"`,
    );
  });

  it('shows the other contact persons (no Primary badge) with Add contact person for the lead', () => {
    const html = render(`/crm/leads/${AMIT.id}`, session([], true), routes, withLead(AMIT));
    expect(html).toContain('Other contact persons');
    expect(html).toContain('Seema Shah');
    expect(html).toContain('Accounts');
    expect(html).toContain('seema@shree.in');
    expect(html).toContain(
      `href="/masters/contact-persons/${SEEMA.id}?returnTo=%2Fcrm%2Fleads%2F${AMIT.id}"`,
    );
    expect(html).not.toContain('>Primary<');
    expect(html).toContain(
      `href="/masters/contact-persons/new?ownerType=LEAD&amp;ownerId=${AMIT.id}&amp;returnTo=%2Fcrm%2Fleads%2F${AMIT.id}"`,
    );
  });

  it('needs customer create too for Convert; hides follow-ups without their permission', () => {
    const html = render(
      `/crm/leads/${AMIT.id}`,
      session(['crm.lead.view', 'crm.lead.edit']),
      routes,
      withLead(AMIT),
    );
    expect(html).toContain(`href="/crm/leads/${AMIT.id}/edit"`);
    expect(html).not.toContain('/convert');
    expect(html).not.toContain('Add activity');
    expect(html).not.toContain('10 Dec 2026, 10:30');
  });

  it('links a converted lead to its customer, without Edit or Convert', () => {
    const html = render(`/crm/leads/${NEHA.id}`, session([], true), routes, withLead(NEHA));
    expect(html).toContain('CUS-0009 — Neha Patel');
    expect(html).toContain(`href="/masters/customers/${NEHA.convertedCustomer?.id ?? ''}"`);
    expect(html).not.toContain('/edit');
    expect(html).not.toContain('/convert');
    // Its people moved to the customer: new ones are added there, not on the lead.
    expect(html).toContain('No contact persons.');
    expect(html).not.toContain('Add contact person');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    expect(render('/crm/leads/not-an-id', session([], true), routes)).toContain('Not found');
  });
});

describe('lead form pages', () => {
  it('opens the create form with New status and the fixed lists', () => {
    const routes: RouteObject[] = [{ path: '/crm/leads/new', element: <LeadCreatePage /> }];
    const html = render('/crm/leads/new', session([], true), routes);
    expect(html).toContain('New lead');
    for (const id of [
      'personName',
      'companyName',
      'mobile',
      'email',
      'source',
      'status',
      'assignedToId',
      'notes',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('Other contact persons');
    expect(html).toContain('No contact persons yet.');
    expect(html).toContain('Add contact person');
    expect(html).toContain('href="/crm/leads"');
  });

  it('opens the edit form with the saved values; a converted lead is not editable', () => {
    const routes: RouteObject[] = [{ path: '/crm/leads/:id/edit', element: <LeadEditPage /> }];
    const fill = (client: QueryClient) => {
      client.setQueryData(leadApi.keys.detail(AMIT.id), AMIT);
      client.setQueryData(leadApi.keys.detail(NEHA.id), NEHA);
    };
    const html = render(`/crm/leads/${AMIT.id}/edit`, session([], true), routes, fill);
    expect(html).toContain('Edit Amit Shah');
    expect(html).toContain('value="Shree Traders"');
    // The lead's other people as rows, without a Primary column.
    expect(personCell(html, 0, 'name')).toContain('value="Seema Shah"');
    expect(personCell(html, 0, 'designation')).toContain('value="Accounts"');
    expect(personCell(html, 0, 'email')).toContain('value="seema@shree.in"');
    expect(personCell(html, 1, 'name')).toBe('');
    expect(primarySwitch(html, 1)).toBe('');
    expect(html).toContain('aria-label="Remove person 1"');

    const converted = render(`/crm/leads/${NEHA.id}/edit`, session([], true), routes, fill);
    expect(converted).toContain('Lead converted');
    expect(converted).not.toContain('id="personName"');
  });
});

describe('convert to customer page', () => {
  const routes: RouteObject[] = [{ path: '/crm/leads/:id/convert', element: <LeadConvertPage /> }];

  it('prefills the customer form from the lead and the suggested code', () => {
    const html = render(`/crm/leads/${AMIT.id}/convert`, session([], true), routes, (client) => {
      client.setQueryData(leadApi.keys.detail(AMIT.id), AMIT);
      client.setQueryData(customerApi.keys.nextCode, { code: 'CUS-0010' });
    });
    expect(html).toContain('Convert to customer');
    expect(html).toContain('value="CUS-0010"');
    expect(html).toContain('value="Shree Traders"');
    expect(html).toContain('value="9876543210"');
    expect(html).toContain('value="amit@shree.in"');
    expect(html).toContain('id="billing.stateCode"');
    expect(html).toContain(`href="/crm/leads/${AMIT.id}"`);
    // Contact persons: the lead's own person as the new primary, then its other people.
    expect(html).toContain('These people move from the lead to the new customer.');
    expect(personCell(html, 0, 'name')).toContain('value="Amit Shah"');
    expect(personCell(html, 0, 'mobile')).toContain('value="9876543210"');
    expect(personCell(html, 0, 'email')).toContain('value="amit@shree.in"');
    expect(primarySwitch(html, 1)).toContain('aria-checked="true"');
    expect(personCell(html, 1, 'name')).toContain('value="Seema Shah"');
    expect(personCell(html, 1, 'designation')).toContain('value="Accounts"');
    expect(primarySwitch(html, 2)).toContain('aria-checked="false"');
    expect(personCell(html, 2, 'name')).toBe('');
  });

  it('points an already converted lead to its customer instead of a form', () => {
    const html = render(`/crm/leads/${NEHA.id}/convert`, session([], true), routes, (client) => {
      client.setQueryData(leadApi.keys.detail(NEHA.id), NEHA);
    });
    expect(html).toContain('Already converted');
    expect(html).not.toContain('id="code"');
  });
});

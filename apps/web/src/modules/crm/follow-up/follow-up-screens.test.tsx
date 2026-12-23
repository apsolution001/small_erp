/**
 * Smoke test of the follow-up screens without a browser (same style as the master screens): pages
 * rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { FollowUp, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { leadApi } from '../lead/lead.api';
import { toWorkListQuery } from '../lead/work-list';
import { followUpApi } from './follow-up.api';
import { FollowUpCreatePage, FollowUpEditPage } from './FollowUpFormPage';
import { FollowUpListPage } from './FollowUpListPage';
import { FollowUpViewPage } from './FollowUpViewPage';

const ME = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const LEAD_ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const CUSTOMER_ID = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

/** Planned and long past due: overdue. */
const CALL: FollowUp = {
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  type: 'CALL',
  lead: { id: LEAD_ID, personName: 'Amit Shah' },
  customer: null,
  dueAt: '2020-01-10T05:00:00.000Z',
  assignedTo: { id: ME, name: 'Ravi Kumar' },
  notes: 'Ask about the quote',
  status: 'PLANNED',
  outcome: null,
  completedAt: null,
  createdAt: '2020-01-09T10:00:00.000Z',
  updatedAt: '2020-01-09T10:00:00.000Z',
};
const VISIT: FollowUp = {
  ...CALL,
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  type: 'VISIT',
  lead: null,
  customer: { id: CUSTOMER_ID, code: 'CUS-0001', name: 'Shree Traders' },
  status: 'DONE',
  outcome: 'Order promised',
  completedAt: '2020-01-10T06:00:00.000Z',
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

describe('follow-up list page', () => {
  const routes: RouteObject[] = [{ path: '/crm/activities', element: <FollowUpListPage /> }];

  it('renders columns, rows (overdue marked), the filters and both actions', () => {
    const html = render('/crm/activities', session([], true), routes, (client) => {
      client.setQueryData(
        followUpApi.keys.list(toWorkListQuery(defaultListState())),
        page([CALL, VISIT]),
      );
    });
    for (const header of ['Due', 'Type', 'Lead / customer', 'Assigned to', 'Status']) {
      expect(html).toContain(header);
    }
    expect(html).toContain('10 Jan 2020, 10:30');
    expect(html).toContain('Lead: Amit Shah');
    expect(html).toContain('Customer: CUS-0001 — Shree Traders');
    // Only the planned one is overdue.
    expect(html.match(/Overdue/g)).toHaveLength(1);
    expect(html).toContain('My activities');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('aria-label="Type"');
    expect(html).toContain('aria-label="Due from"');
    expect(html).toContain('aria-label="Due to"');
    expect(html).toContain('New activity');
    expect(html).toContain('Export Excel');
  });

  it('"My follow-ups" filters by the signed-in user from the URL', () => {
    const html = render(
      `/crm/activities?assignedToId=${ME}`,
      session(['crm.followUp.view']),
      routes,
      (client) => {
        client.setQueryData(
          followUpApi.keys.list(toWorkListQuery(defaultListState(), { assignedToId: ME })),
          page([CALL]),
        );
      },
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Lead: Amit Shah');
    expect(html).not.toContain('New activity');
    expect(html).not.toContain('Export Excel');
  });
});

describe('follow-up view page', () => {
  const routes: RouteObject[] = [{ path: '/crm/activities/:id', element: <FollowUpViewPage /> }];
  const withRecord = (followUp: FollowUp) => (client: QueryClient) => {
    client.setQueryData(followUpApi.keys.detail(followUp.id), followUp);
  };

  it('shows a planned follow-up with Mark done and Edit', () => {
    const html = render(`/crm/activities/${CALL.id}`, session([], true), routes, withRecord(CALL));
    expect(html).toContain('Call activity');
    expect(html).toContain(`href="/crm/leads/${LEAD_ID}"`);
    expect(html).toContain('Ask about the quote');
    expect(html).toContain('Overdue');
    expect(html).toContain('Mark done');
    expect(html).toContain(`href="/crm/activities/${CALL.id}/edit"`);
  });

  it('offers no Mark done once done; no actions for a view-only user', () => {
    const done = render(
      `/crm/activities/${VISIT.id}`,
      session([], true),
      routes,
      withRecord(VISIT),
    );
    expect(done).toContain(`href="/masters/customers/${CUSTOMER_ID}"`);
    expect(done).toContain('Order promised');
    expect(done).not.toContain('Mark done');
    expect(done).not.toContain('Overdue');

    const viewOnly = render(
      `/crm/activities/${CALL.id}`,
      session(['crm.followUp.view']),
      routes,
      withRecord(CALL),
    );
    expect(viewOnly).not.toContain('Mark done');
    expect(viewOnly).not.toContain('/edit');
  });
});

describe('follow-up form pages', () => {
  it('prefills the lead from ?leadId= and assigns it to me; Cancel goes back to the lead', () => {
    const routes: RouteObject[] = [
      { path: '/crm/activities/new', element: <FollowUpCreatePage /> },
    ];
    const html = render(
      `/crm/activities/new?leadId=${LEAD_ID}`,
      session([], true),
      routes,
      (client) => {
        client.setQueryData([...leadApi.options.key, optionsQuery('', LEAD_ID)], {
          items: [{ id: LEAD_ID, code: null, name: 'Amit Shah', isActive: true }],
          truncated: false,
        });
      },
    );
    expect(html).toContain('New activity');
    expect(html).toContain('For a lead');
    expect(html).toContain('For a customer');
    expect(html).toContain('id="leadId"');
    expect(html).not.toContain('id="customerId"');
    expect(html).toContain('Amit Shah');
    for (const id of ['type', 'dueDate', 'dueTime', 'assignedToId', 'notes', 'status', 'outcome']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('type="date"');
    expect(html).toContain('type="time"');
    expect(html).toContain(`href="/crm/leads/${LEAD_ID}"`);
  });

  it('Cancel goes back to a valid ?returnTo= (path and search); an unsafe one is ignored', () => {
    const routes: RouteObject[] = [
      { path: '/crm/activities/new', element: <FollowUpCreatePage /> },
      { path: '/crm/activities/:id/edit', element: <FollowUpEditPage /> },
    ];
    const back = `/crm/leads/${LEAD_ID}?tab=timeline`;
    const created = render(
      `/crm/activities/new?leadId=${LEAD_ID}&returnTo=${encodeURIComponent(back)}`,
      session([], true),
      routes,
    );
    expect(created).toContain(`href="/crm/leads/${LEAD_ID}?tab=timeline"`);

    const edited = render(
      `/crm/activities/${CALL.id}/edit?returnTo=${encodeURIComponent('/crm/activities?status=DONE')}`,
      session([], true),
      routes,
      (client) => {
        client.setQueryData(followUpApi.keys.detail(CALL.id), CALL);
      },
    );
    expect(edited).toContain('href="/crm/activities?status=DONE"');

    for (const unsafe of ['//evil.com', 'https://evil.com', '/\\evil.com']) {
      const html = render(
        `/crm/activities/${CALL.id}/edit?returnTo=${encodeURIComponent(unsafe)}`,
        session([], true),
        routes,
        (client) => {
          client.setQueryData(followUpApi.keys.detail(CALL.id), CALL);
        },
      );
      expect(html, unsafe).toContain(`href="/crm/activities/${CALL.id}"`);
      expect(html, unsafe).not.toContain('evil.com"');
    }
  });

  it('prefills the customer from ?customerId=', () => {
    const routes: RouteObject[] = [
      { path: '/crm/activities/new', element: <FollowUpCreatePage /> },
    ];
    const html = render(`/crm/activities/new?customerId=${CUSTOMER_ID}`, session([], true), routes);
    expect(html).toContain('id="customerId"');
    expect(html).not.toContain('id="leadId"');
    expect(html).toContain(`href="/masters/customers/${CUSTOMER_ID}"`);
  });

  it('opens the edit form with the due date and time in India time', () => {
    const routes: RouteObject[] = [
      { path: '/crm/activities/:id/edit', element: <FollowUpEditPage /> },
    ];
    const html = render(`/crm/activities/${CALL.id}/edit`, session([], true), routes, (client) => {
      client.setQueryData(followUpApi.keys.detail(CALL.id), CALL);
    });
    expect(html).toContain('Edit activity');
    expect(html).toContain('value="2020-01-10"');
    expect(html).toContain('value="10:30"');
    expect(html).toContain(`href="/crm/activities/${CALL.id}"`);
  });
});

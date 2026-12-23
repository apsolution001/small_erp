/**
 * Smoke test of the lead screens without a browser (same style as the master screens): pages
 * rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type {
  FollowUp,
  LeadDetail,
  LeadStage,
  LeadTimelineEvent,
  PermissionKey,
  SessionResponse,
} from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { format } from 'date-fns';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { personCell, primarySwitch } from '@/components/contact-persons/contact-persons-test-utils';
import { defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { followUpApi } from '../follow-up/follow-up.api';
import { leadStageApi } from '../lead-stage/lead-stage.api';
import { leadApi } from './lead.api';
import { leadTimelineApi } from './lead-timeline.api';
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
  title: null,
  stage: { id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a', name: 'Qualified', kind: 'OPEN' },
  customer: null,
  expectedValue: '0.00',
  expectedCloseDate: null,
  closedAt: null,
  assignedTo: { id: ME, name: 'Ravi Kumar' },
  notes: 'Wants 2 tonnes a month',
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
  stage: { id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b', name: 'Won', kind: 'WON' },
  closedAt: '2026-12-11T10:00:00.000Z',
  assignedTo: null,
  customer: {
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
      'Stage',
      'Assigned to',
      'Created',
    ]) {
      expect(html).toContain(header);
    }
    expect(html).toContain('Amit Shah');
    expect(html).toContain('Referral');
    expect(html).toContain('Qualified');
    expect(html).toContain('Won');
    expect(html).toContain('aria-label="Stage"');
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

  it('links a lead with a customer to it: Edit stays, no Convert', () => {
    const html = render(`/crm/leads/${NEHA.id}`, session([], true), routes, withLead(NEHA));
    expect(html).toContain('CUS-0009 — Neha Patel');
    expect(html).toContain(`href="/masters/customers/${NEHA.customer?.id ?? ''}"`);
    expect(html).toContain(`href="/crm/leads/${NEHA.id}/edit"`);
    expect(html).not.toContain('/convert');
  });

  it('shows "not found" for a malformed id without calling the API', () => {
    expect(render('/crm/leads/not-an-id', session([], true), routes)).toContain('Not found');
  });
});

describe('lead form pages', () => {
  it('opens the create form with the stage, deal and fixed-list fields', () => {
    const routes: RouteObject[] = [{ path: '/crm/leads/new', element: <LeadCreatePage /> }];
    const html = render('/crm/leads/new', session([], true), routes);
    expect(html).toContain('New lead');
    for (const id of [
      'personName',
      'companyName',
      'mobile',
      'email',
      'source',
      'title',
      'customerId',
      'stageId',
      'expectedValue',
      'expectedCloseDate',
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

  it('opens the edit form with the saved values; a lead with a customer stays editable', () => {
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
    expect(converted).toContain('Edit Neha Patel');
    expect(converted).toContain('id="personName"');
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

  it('points a lead that already has a customer to it instead of a form', () => {
    const html = render(`/crm/leads/${NEHA.id}/convert`, session([], true), routes, (client) => {
      client.setQueryData(leadApi.keys.detail(NEHA.id), NEHA);
    });
    expect(html).toContain('Already a customer');
    expect(html).not.toContain('id="code"');
  });
});

const STAGE_LIST: LeadStage[] = [
  {
    id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    name: 'New',
    kind: 'OPEN',
    sortOrder: 1,
    isActive: false,
    isQuotationStage: false,
    leadCount: 0,
  },
  {
    id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
    name: 'Contacted',
    kind: 'OPEN',
    sortOrder: 2,
    isActive: true,
    isQuotationStage: false,
    leadCount: 0,
  },
  { ...AMIT.stage, sortOrder: 3, isActive: true, isQuotationStage: false, leadCount: 1 },
  { ...NEHA.stage, sortOrder: 4, isActive: true, isQuotationStage: false, leadCount: 1 },
];

describe('lead stage pieces on the lead screens', () => {
  const viewRoutes: RouteObject[] = [{ path: '/crm/leads/:id', element: <LeadViewPage /> }];
  const withStages = (stages: LeadStage[]) => (client: QueryClient) => {
    client.setQueryData(leadApi.keys.detail(AMIT.id), AMIT);
    client.setQueryData(leadStageApi.keys.list, { items: stages });
  };
  const moveButton = (html: string) =>
    /<button[^>]*aria-label="Move Amit Shah to another stage"[^>]*>/.exec(html)?.[0] ?? null;

  it('offers "Move to…" to a lead editor while another active stage exists', () => {
    const html = render(
      `/crm/leads/${AMIT.id}`,
      session([], true),
      viewRoutes,
      withStages(STAGE_LIST),
    );
    const button = moveButton(html);
    expect(button).not.toBeNull();
    expect(button).not.toContain('disabled=""');
    expect(html).toContain('Move to…');
  });

  it('disables "Move to…" when no OTHER active stage exists (inactive ones are never offered)', () => {
    const onlyCurrent = STAGE_LIST.map((stage) =>
      stage.id === AMIT.stage.id ? stage : { ...stage, isActive: false },
    );
    const html = render(
      `/crm/leads/${AMIT.id}`,
      session([], true),
      viewRoutes,
      withStages(onlyCurrent),
    );
    expect(moveButton(html)).toContain('disabled=""');
  });

  it('hides "Move to…" without crm.lead.edit', () => {
    const html = render(
      `/crm/leads/${AMIT.id}`,
      session(['crm.lead.view']),
      viewRoutes,
      withStages(STAGE_LIST),
    );
    expect(moveButton(html)).toBeNull();
  });

  it('the create form names the first ACTIVE open stage as the default', () => {
    const routes: RouteObject[] = [{ path: '/crm/leads/new', element: <LeadCreatePage /> }];
    const html = render('/crm/leads/new', session([], true), routes, (client) => {
      client.setQueryData(leadStageApi.keys.list, { items: STAGE_LIST });
    });
    expect(html).toContain('Contacted (first open stage)');
    expect(html).not.toContain('New (first open stage)');
  });
});

describe('lead timeline card', () => {
  const routes: RouteObject[] = [{ path: '/crm/leads/:id', element: <LeadViewPage /> }];
  const USER = { id: ME, name: 'Ravi Kumar' };
  const CUSTOMER_ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
  const EVENTS: LeadTimelineEvent[] = [
    {
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51',
      kind: 'LEAD_WON',
      at: '2026-12-23T12:40:00.000Z',
      by: USER,
      title: 'Marked as won',
      details: [],
      link: null,
    },
    {
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c52',
      kind: 'LEAD_STAGE_CHANGED',
      at: '2026-12-23T12:10:00.000Z',
      by: null,
      title: 'Stage changed from New to Qualified',
      details: [
        { label: 'Notes', from: 'old note', to: null },
        { label: 'Mobile', from: '9876543210', to: '9123456780' },
      ],
      link: null,
    },
    {
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c53',
      kind: 'LEAD_CONVERTED',
      at: '2026-12-20T12:00:00.000Z',
      by: USER,
      title: 'Converted to customer CUS-0009 Neha Patel',
      details: [{ label: 'Person name', from: null, to: 'Amit Shah' }],
      link: { type: 'CUSTOMER', id: CUSTOMER_ID },
    },
  ];
  const withTimeline =
    (items: LeadTimelineEvent[], nextCursor: string | null = null) =>
    (client: QueryClient) => {
      client.setQueryData(leadApi.keys.detail(AMIT.id), AMIT);
      client.setQueryData(leadTimelineApi.keys.timeline(AMIT.id), {
        pages: [{ items, nextCursor }],
        pageParams: [null],
      });
    };
  const view = (permissions: PermissionKey[], fill: (client: QueryClient) => void) =>
    render(`/crm/leads/${AMIT.id}`, session(permissions, permissions.length === 0), routes, fill);
  const dayOf = (iso: string) => format(new Date(iso), 'dd MMM yyyy');
  const sectionDays = (html: string) =>
    [...html.matchAll(/<section[^>]*aria-label="([^"]*)"/g)].map((found) => found[1]);

  it('groups the events by day (one heading per day), newest first; "System" without a user', () => {
    const html = view([], withTimeline(EVENTS));
    expect(html).toContain('Timeline');
    const days = [...new Set(EVENTS.map((event) => dayOf(event.at)))];
    expect(sectionDays(html).filter((day) => days.includes(day ?? ''))).toEqual(days);
    const order = EVENTS.map((event) => html.indexOf(event.title));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(html).toContain('System');
    expect(html).not.toContain('Load more');
  });

  it('writes each detail as "Label: from → to" ("empty" when cleared, no "from" when first set)', () => {
    const html = view([], withTimeline(EVENTS));
    expect(html).toContain('Notes: old note → empty');
    expect(html).toContain('Mobile: 9876543210 → 9123456780');
    expect(html).toContain('Person name: Amit Shah');
    expect(html).not.toContain('Person name: empty');
  });

  it('links the event’s record (back to this lead) only with that page’s permission', () => {
    const admin = view([], withTimeline(EVENTS));
    expect(admin).toContain('Open customer');
    expect(admin).toContain(
      `href="/masters/customers/${CUSTOMER_ID}?returnTo=%2Fcrm%2Fleads%2F${AMIT.id}"`,
    );
    const viewer = view(['crm.lead.view'], withTimeline(EVENTS));
    expect(viewer).toContain('Converted to customer CUS-0009 Neha Patel');
    expect(viewer).not.toContain('Open customer');
  });

  it('offers "Load more" while an older page exists; says so when nothing happened yet', () => {
    const cursor = '1766491200000000.a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c53';
    expect(view([], withTimeline(EVENTS, cursor))).toContain('Load more');
    expect(view([], withTimeline([]))).toContain('Nothing has happened on this lead yet.');
  });
});

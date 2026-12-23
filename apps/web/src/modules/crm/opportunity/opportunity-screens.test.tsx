/**
 * Smoke test of the Opportunity screens without a browser (same style as `uom-screens.test.tsx`):
 * pages rendered to HTML with react-dom/server, the query cache pre-filled.
 */
import type { Opportunity, OpportunityStage, PermissionKey, SessionResponse } from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { SessionContext } from '@/core/auth/session-context';
import { optionsQuery } from '@/core/options/options';
import { opportunityApi, opportunityListQuery } from './opportunity.api';
import { STAGES } from './opportunity-display';
import { OpportunityBoardPage } from './OpportunityBoardPage';
import { OpportunityCreatePage, OpportunityEditPage } from './OpportunityFormPage';
import { OpportunityListPage } from './OpportunityListPage';
import { OpportunityViewPage } from './OpportunityViewPage';

const ME = { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' };
const CUSTOMER = { id: '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d', code: 'CUS-0001', name: 'Acme' };
const LEAD = { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', personName: 'Neha Jain' };

const DEAL: Opportunity = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  title: 'Steel rods for plant 2',
  lead: null,
  customer: CUSTOMER,
  stage: 'PROPOSAL',
  expectedValue: '125000.50',
  expectedCloseDate: '2026-12-31',
  owner: ME,
  notes: 'Wants delivery in two lots',
  closedAt: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const LEAD_DEAL: Opportunity = {
  ...DEAL,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  title: 'Gate grills',
  lead: LEAD,
  customer: null,
  stage: 'NEW',
  expectedValue: '8000.00',
  expectedCloseDate: null,
  notes: null,
};

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: { ...ME, email: 'ravi@shop.com', mobile: null, mustChangePassword: false },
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

const withMeOption = (client: QueryClient) => {
  client.setQueryData([...opportunityApi.userOptions.key, optionsQuery('', ME.id)], {
    items: [{ id: ME.id, code: null, name: ME.name, isActive: true }],
    truncated: false,
  });
};

describe('Opportunity list page', () => {
  const routes: RouteObject[] = [{ path: '/crm/opportunities', element: <OpportunityListPage /> }];
  const withList = (client: QueryClient) => {
    client.setQueryData(opportunityApi.keys.list(opportunityListQuery(defaultListState(), null)), {
      items: [DEAL, LEAD_DEAL],
      total: 2,
      page: 1,
      pageSize: 50,
    });
  };

  it('renders title, party, stage, value, close date and owner, with stage and owner filters', () => {
    const html = render('/crm/opportunities', session([], true), routes, withList);
    expect(html).toContain('Steel rods for plant 2');
    expect(html).toContain('Acme (customer)');
    expect(html).toContain('Neha Jain (lead)');
    expect(html).toContain('Proposal');
    expect(html).toContain('125000.50');
    expect(html).toContain('31 Dec 2026');
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('2 records');
    expect(html).toContain('aria-label="Stage"');
    expect(html).toContain('All owners');
    expect(html).not.toContain('aria-label="Status"');
    expect(html).toContain('href="/crm/opportunities/board"');
    expect(html).toContain('New opportunity');
    expect(html).toContain('Export Excel');
  });

  it('hides New and Export without their permissions', () => {
    const html = render('/crm/opportunities', session(['crm.opportunity.view']), routes, withList);
    expect(html).toContain('Steel rods for plant 2');
    expect(html).not.toContain('New opportunity');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Opportunity board page', () => {
  const routes: RouteObject[] = [
    { path: '/crm/opportunities/board', element: <OpportunityBoardPage /> },
  ];
  const column = (items: Opportunity[], total = items.length) => ({
    pages: [{ items, total, page: 1, pageSize: 50 }],
    pageParams: [1],
  });
  const withColumns = (ownerId: string | null) => (client: QueryClient) => {
    const cards: Partial<Record<OpportunityStage, Opportunity[]>> = {
      NEW: [LEAD_DEAL],
      PROPOSAL: [DEAL],
    };
    for (const stage of STAGES) {
      const items = cards[stage] ?? [];
      client.setQueryData(
        opportunityApi.keys.boardColumn(stage, ownerId),
        column(items, stage === 'PROPOSAL' ? 51 : items.length),
      );
    }
  };

  it('shows five columns with counts, values, cards and Move to…', () => {
    const html = render('/crm/opportunities/board', session([], true), routes, withColumns(null));
    for (const label of ['New', 'Proposal', 'Negotiation', 'Won', 'Lost']) {
      expect(html).toContain(`aria-label="${label} stage"`);
    }
    expect(html).toContain('Gate grills');
    expect(html).toContain('Value 8000.00');
    expect(html).toContain('Value of 1 shown: 125000.50');
    expect(html).toContain('>51<');
    expect(html).toContain('Show more');
    expect(html).toContain('No opportunities.');
    expect(html).toContain('Move to…');
    expect(html).toContain(`href="/crm/opportunities/${DEAL.id}"`);
    expect(html).toContain('href="/crm/opportunities"');
  });

  it('applies the owner filter to every column and keeps it on the List link', () => {
    const html = render(
      `/crm/opportunities/board?ownerId=${ME.id}`,
      session([], true),
      routes,
      (client) => {
        withColumns(ME.id)(client);
        withMeOption(client);
      },
    );
    expect(html).toContain('Steel rods for plant 2');
    expect(html).toContain(`href="/crm/opportunities?ownerId=${ME.id}"`);
  });

  it('hides Move to… and New from a view-only user', () => {
    const html = render(
      '/crm/opportunities/board',
      session(['crm.opportunity.view']),
      routes,
      withColumns(null),
    );
    expect(html).toContain('Gate grills');
    expect(html).not.toContain('Move to…');
    expect(html).not.toContain('New opportunity');
  });

  it('shows loading columns before the first answers', () => {
    const html = render('/crm/opportunities/board', session([], true), routes);
    expect(html).toContain('data-slot="skeleton"');
  });
});

describe('Opportunity view page', () => {
  const routes: RouteObject[] = [
    { path: '/crm/opportunities/:id', element: <OpportunityViewPage /> },
  ];
  const withRecord = (client: QueryClient) => {
    client.setQueryData(opportunityApi.keys.detail(DEAL.id), DEAL);
  };

  it('shows the fields with Move to… and Edit', () => {
    const html = render(
      `/crm/opportunities/${DEAL.id}`,
      session(['crm.opportunity.view', 'crm.opportunity.edit', 'masters.customer.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('Steel rods for plant 2');
    expect(html).toContain('Proposal');
    expect(html).toContain(`href="/masters/customers/${CUSTOMER.id}"`);
    expect(html).toContain('125000.50');
    expect(html).toContain('31 Dec 2026');
    expect(html).toContain('Wants delivery in two lots');
    expect(html).toContain('Move to…');
    expect(html).toContain(`href="/crm/opportunities/${DEAL.id}/edit"`);
  });

  it('shows no action to a view-only user', () => {
    const html = render(
      `/crm/opportunities/${DEAL.id}`,
      session(['crm.opportunity.view']),
      routes,
      withRecord,
    );
    expect(html).toContain('CUS-0001 — Acme');
    expect(html).not.toContain('Move to…');
    expect(html).not.toContain('/edit');
  });

  it('shows "not found" for a malformed id', () => {
    const html = render('/crm/opportunities/not-an-id', session([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Opportunity form page', () => {
  it('opens New: for a lead, stage New, value 0, owned by me', () => {
    const routes: RouteObject[] = [
      { path: '/crm/opportunities/new', element: <OpportunityCreatePage /> },
    ];
    const html = render('/crm/opportunities/new', session([], true), routes, withMeOption);
    expect(html).toContain('New opportunity');
    for (const id of [
      'title',
      'partyType',
      'leadId',
      'stage',
      'expectedValue',
      'expectedCloseDate',
      'ownerId',
      'notes',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="customerId"');
    expect(html).toContain('For a lead');
    expect(html).toContain('For a customer');
    expect(html).toContain('Choose a lead');
    expect(html).toContain('value="0"');
    expect(html).toContain('type="date"');
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('href="/crm/opportunities"');
  });

  it('opens Edit of a customer deal with the customer field and saved values', () => {
    const routes: RouteObject[] = [
      { path: '/crm/opportunities/:id/edit', element: <OpportunityEditPage /> },
    ];
    const html = render(
      `/crm/opportunities/${DEAL.id}/edit`,
      session([], true),
      routes,
      (client) => {
        client.setQueryData(opportunityApi.keys.detail(DEAL.id), DEAL);
        withMeOption(client);
      },
    );
    expect(html).toContain('Edit Steel rods for plant 2');
    expect(html).toContain('id="customerId"');
    expect(html).not.toContain('id="leadId"');
    expect(html).toContain('value="125000.50"');
    expect(html).toContain('value="2026-12-31"');
    expect(html).toContain(`href="/crm/opportunities/${DEAL.id}"`);
  });
});

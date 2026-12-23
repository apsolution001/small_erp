/**
 * Quotations on a lead's View page (rendered to HTML, cache pre-filled, as in
 * `lead-screens.test.tsx`): the "Create quotation" button, the Quotations card and the timeline
 * link of a quotation event.
 */
import {
  quotationListQuerySchema,
  type FollowUp,
  type LeadDetail,
  type LeadTimelineEvent,
  type PermissionKey,
} from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { quotationApi, type QuotationRow } from '@/modules/sales/quotation/quotation.api';
import { followUpApi } from '../follow-up/follow-up.api';
import { leadApi } from './lead.api';
import { leadQuotationsQuery } from './lead-quotations';
import { leadTimelineApi } from './lead-timeline.api';
import { LeadViewPage } from './LeadViewPage';
import { toWorkListQuery } from './work-list';

const CUSTOMER = {
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  code: 'CUS-0009',
  name: 'Shree Traders',
};
/** An open lead that already has a customer. */
const LEAD: LeadDetail = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  personName: 'Amit Shah',
  companyName: 'Shree Traders',
  mobile: '9876543210',
  email: null,
  source: 'REFERRAL',
  title: null,
  stage: { id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a', name: 'Qualified', kind: 'OPEN' },
  customer: CUSTOMER,
  expectedValue: '0.00',
  expectedCloseDate: null,
  closedAt: null,
  assignedTo: null,
  notes: null,
  contactPersons: [],
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const LEAD_ONLY: LeadDetail = { ...LEAD, customer: null };

const SENT: QuotationRow = {
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'QUO-1226-0007',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'SENT',
  customer: { ...CUSTOMER, stateCode: '27' },
  validUntil: null,
  paymentTerm: null,
  lead: { id: LEAD.id, title: null, personName: LEAD.personName },
  taxMode: 'INTRA',
  taxableTotal: '1425.00',
  cgstTotal: '128.25',
  sgstTotal: '128.25',
  igstTotal: '0.00',
  grandTotal: '1681.50',
};
const DRAFT: QuotationRow = {
  ...SENT,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  documentDate: '2026-12-15',
  status: 'DRAFT',
  postedAt: null,
  grandTotal: '250.00',
};

const VIEW_URL = `/crm/leads/${LEAD.id}`;
const BACK = `returnTo=${encodeURIComponent(VIEW_URL)}`;
const routes: RouteObject[] = [{ path: '/crm/leads/:id', element: <LeadViewPage /> }];

interface ViewOptions {
  lead?: LeadDetail;
  url?: string;
  fill?: (client: QueryClient) => void;
}

function view(
  permissions: PermissionKey[],
  { lead = LEAD, url = VIEW_URL, fill }: ViewOptions = {},
): string {
  return renderPage(url, testSession(permissions), routes, (client) => {
    client.setQueryData(leadApi.keys.detail(lead.id), lead);
    fill?.(client);
  });
}

/** Where the link with this accessible name goes; `null` when there is none. */
function linkHref(html: string, name: string): string | null {
  for (const [, attributes = '', content = ''] of html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
    if (content.replace(/<[^>]*>/g, '').trim() !== name) continue;
    return /href="([^"]*)"/.exec(attributes)?.[1]?.replaceAll('&amp;', '&') ?? null;
  }
  return null;
}

describe('"Create quotation" on the lead page', () => {
  /** The quotation pages themselves need `view`, so the button needs it next to `create`. */
  const NEEDED: PermissionKey[] = [
    'crm.lead.view',
    'sales.quotation.view',
    'sales.quotation.create',
  ];
  const NEEDED_TO_CONVERT: PermissionKey[] = [
    ...NEEDED,
    'crm.lead.edit',
    'masters.customer.create',
  ];

  it('a lead with a customer: opens the new quotation of this lead and comes back here', () => {
    expect(linkHref(view(NEEDED), 'Create quotation')).toBe(
      `/sales/quotations/new?leadId=${LEAD.id}&${BACK}`,
    );
  });

  it.each(['sales.quotation.view', 'sales.quotation.create'] as const)(
    'a lead with a customer: hidden without %s',
    (missing) => {
      const html = view(NEEDED_TO_CONVERT.filter((permission) => permission !== missing));
      expect(html).toContain('Amit Shah');
      expect(linkHref(html, 'Create quotation')).toBeNull();
    },
  );

  it('a lead without a customer: opens the convert page with the quotation next', () => {
    const html = view(NEEDED_TO_CONVERT, { lead: LEAD_ONLY });
    expect(linkHref(html, 'Create quotation')).toBe(
      `/crm/leads/${LEAD.id}/convert?next=quotation&${BACK}`,
    );
    // The plain conversion stays as it was.
    expect(linkHref(html, 'Convert to customer')).toBe(`/crm/leads/${LEAD.id}/convert`);
  });

  it.each([
    'sales.quotation.view',
    'sales.quotation.create',
    'crm.lead.edit',
    'masters.customer.create',
  ] as const)('a lead without a customer: hidden without %s', (missing) => {
    const permissions = NEEDED_TO_CONVERT.filter((permission) => permission !== missing);
    const html = view(permissions, { lead: LEAD_ONLY });
    expect(html).toContain('Amit Shah');
    expect(linkHref(html, 'Create quotation')).toBeNull();
  });

  it.each(['WON', 'LOST'] as const)('hidden on a %s lead, with or without a customer', (kind) => {
    for (const lead of [LEAD, LEAD_ONLY]) {
      const html = view(NEEDED_TO_CONVERT, {
        lead: { ...lead, stage: { ...lead.stage, name: 'Finished', kind } },
      });
      expect(html).toContain('Finished');
      expect(linkHref(html, 'Create quotation')).toBeNull();
    }
  });
});

describe('Quotations card of the lead page', () => {
  const VIEWER: PermissionKey[] = ['crm.lead.view', 'sales.quotation.view'];
  const withQuotations =
    (items: QuotationRow[], total = items.length) =>
    (client: QueryClient) => {
      client.setQueryData(quotationApi.keys.list(leadQuotationsQuery(LEAD.id)), {
        items,
        total,
        page: 1,
        pageSize: 10,
      });
    };

  it('asks for the quotations of this lead only, with a query the API accepts', () => {
    expect(quotationListQuerySchema.parse(leadQuotationsQuery(LEAD.id))).toMatchObject({
      leadId: LEAD.id,
      sort: 'documentDate',
      dir: 'desc',
      page: 1,
    });
  });

  it('shows number (or Draft), date, total and status, each linked to its page', () => {
    const html = view(VIEWER, { fill: withQuotations([DRAFT, SENT]) });
    expect(html).toContain('>Quotations</div>');
    for (const header of ['Number', 'Date', 'Grand total', 'Status']) {
      expect(html).toContain(`>${header}</th>`);
    }
    for (const text of ['09 Dec 2026', '15 Dec 2026', '1,681.50', '250.00', 'Sent']) {
      expect(html).toContain(text);
    }
    expect(linkHref(html, 'QUO-1226-0007')).toBe(`/sales/quotations/${SENT.id}`);
    expect(linkHref(html, 'Draft')).toBe(`/sales/quotations/${DRAFT.id}`);
    expect(html).not.toContain('No quotations for this lead yet.');
  });

  it('says so when the lead has no quotations', () => {
    const html = view(VIEWER, { fill: withQuotations([]) });
    expect(html).toContain('No quotations for this lead yet.');
  });

  it('says how many there are when only the newest are shown', () => {
    const html = view(VIEWER, { fill: withQuotations([DRAFT, SENT], 12) });
    expect(html).toContain('Showing the newest 2 of 12 quotations.');
    expect(html).toContain('Show more');
  });

  it('is hidden without sales.quotation.view, even when the user may create quotations', () => {
    const html = view(['crm.lead.view', 'sales.quotation.create'], {
      fill: withQuotations([SENT]),
    });
    expect(html).not.toContain('>Quotations</div>');
    expect(html).not.toContain('QUO-1226-0007');
  });

  it('leaves the URL state to the Activities table: its search and page do not touch the card', () => {
    const CALL: FollowUp = {
      id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
      type: 'CALL',
      lead: { id: LEAD.id, personName: LEAD.personName },
      customer: null,
      dueAt: '2026-12-10T05:00:00.000Z',
      assignedTo: { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' },
      notes: null,
      status: 'DONE',
      outcome: 'Sent the quote',
      completedAt: '2026-12-10T05:30:00.000Z',
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-10T05:30:00.000Z',
    };
    const html = view([...VIEWER, 'crm.followUp.view'], {
      url: `${VIEW_URL}?q=quote&page=2`,
      fill: (client) => {
        withQuotations([SENT])(client);
        const state = { ...defaultListState(), q: 'quote', page: 2 };
        client.setQueryData(followUpApi.keys.list(toWorkListQuery(state, { leadId: LEAD.id })), {
          items: [CALL],
          total: 51,
          page: 2,
          pageSize: 50,
        });
      },
    });
    // The activities follow the URL; the card still shows its own first page, unsearched.
    expect(html).toContain('10 Dec 2026, 10:30');
    expect(html).toContain('value="quote"');
    expect(linkHref(html, 'QUO-1226-0007')).toBe(`/sales/quotations/${SENT.id}`);
  });
});

describe('quotation events on the lead timeline', () => {
  const event = (kind: LeadTimelineEvent['kind'], title: string): LeadTimelineEvent => ({
    id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c51',
    kind,
    at: '2026-12-23T12:40:00.000Z',
    by: null,
    title,
    details: [],
    link: { type: 'QUOTATION', id: SENT.id },
  });
  const withEvent = (item: LeadTimelineEvent) => (client: QueryClient) => {
    client.setQueryData(leadTimelineApi.keys.timeline(LEAD.id), {
      pages: [{ items: [item], nextCursor: null }],
      pageParams: [null],
    });
  };

  it.each([
    ['QUOTATION_CREATED', 'Quotation draft created'],
    ['QUOTATION_SENT', 'Quotation QUO-1226-0007 sent'],
    ['QUOTATION_CANCELLED', 'Quotation QUO-1226-0007 cancelled'],
  ] as const)('%s opens the quotation and comes back to the lead', (kind, title) => {
    const html = view(['crm.lead.view', 'sales.quotation.view'], {
      fill: withEvent(event(kind, title)),
    });
    expect(html).toContain(title);
    expect(linkHref(html, 'Open quotation')).toBe(`/sales/quotations/${SENT.id}?${BACK}`);
  });

  it('has no link without sales.quotation.view', () => {
    const html = view(['crm.lead.view'], {
      fill: withEvent(event('QUOTATION_CREATED', 'Quotation draft created')),
    });
    expect(html).toContain('Quotation draft created');
    expect(linkHref(html, 'Open quotation')).toBeNull();
  });
});

/** Pure helpers of the opportunity screens: display, totals, board columns, URL filter, form. */
import type { Opportunity } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { summarizeBoardColumn } from './board-column';
import {
  boardColumnQuery,
  opportunityListQuery,
  opportunityPaths,
  readOwnerParam,
  withOwnerParam,
} from './opportunity.api';
import {
  formatDate,
  partyLabel,
  STAGES,
  stageBadgeVariant,
  stageLabel,
  sumAmounts,
} from './opportunity-display';
import {
  emptyOpportunityValues,
  placePartyError,
  toOpportunityFormValues,
  toOpportunityRequest,
} from './opportunity-form';

const OWNER = { id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', name: 'Ravi Kumar' };
const LEAD = { id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718', personName: 'Neha Jain' };
const CUSTOMER = { id: '4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d', code: 'CUS-0001', name: 'Acme' };

const DEAL: Opportunity = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  title: 'Steel rods for plant 2',
  lead: null,
  customer: CUSTOMER,
  stage: 'PROPOSAL',
  expectedValue: '125000.50',
  expectedCloseDate: '2026-12-31',
  owner: OWNER,
  notes: null,
  closedAt: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

describe('display', () => {
  it('lists the stages in board order with their labels', () => {
    expect(STAGES).toEqual(['NEW', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST']);
    expect(stageLabel('NEGOTIATION')).toBe('Negotiation');
    expect(stageBadgeVariant('WON')).toBe('default');
    expect(stageBadgeVariant('LOST')).toBe('destructive');
  });

  it('names the party with its kind', () => {
    expect(partyLabel(DEAL)).toBe('Acme (customer)');
    expect(partyLabel({ customer: null, lead: LEAD })).toBe('Neha Jain (lead)');
    expect(partyLabel({ customer: null, lead: null })).toBeNull();
  });

  it('formats calendar dates and keeps null', () => {
    expect(formatDate('2026-12-31')).toBe('31 Dec 2026');
    expect(formatDate(null)).toBeNull();
  });
});

describe('sumAmounts', () => {
  it('adds amounts exactly (no floating-point error)', () => {
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30');
    expect(sumAmounts(['125000.50', '0', '99.5'])).toBe('125100.00');
    expect(sumAmounts(['9999999999999.99', '0.01'])).toBe('10000000000000.00');
  });

  it('is 0.00 for no cards and keeps small totals padded', () => {
    expect(sumAmounts([])).toBe('0.00');
    expect(sumAmounts(['0.05'])).toBe('0.05');
  });

  it('refuses text that is not an amount', () => {
    expect(() => sumAmounts(['12,000'])).toThrow();
  });
});

describe('summarizeBoardColumn', () => {
  const second: Opportunity = { ...DEAL, id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0' };

  it('joins pages, drops duplicates, and knows when the column is complete', () => {
    const summary = summarizeBoardColumn([
      { items: [DEAL], total: 2 },
      { items: [DEAL, second], total: 2 },
    ]);
    expect(summary.cards.map((card) => card.id)).toEqual([DEAL.id, second.id]);
    expect(summary.total).toBe(2);
    expect(summary.loadedValue).toBe('250001.00');
    expect(summary.complete).toBe(true);
  });

  it('is incomplete while the stage has more cards than loaded', () => {
    const summary = summarizeBoardColumn([{ items: [DEAL], total: 60 }]);
    expect(summary.complete).toBe(false);
    expect(summary.total).toBe(60);
  });
});

describe('list query and owner filter', () => {
  it('never sends the active / inactive status, adds the owner when filtered', () => {
    const state = { ...defaultListState(), filters: { stage: 'WON' } };
    expect(opportunityListQuery(state, null)).toEqual({
      q: undefined,
      sort: undefined,
      dir: undefined,
      stage: 'WON',
      page: 1,
      pageSize: 50,
    });
    const exported = opportunityListQuery(state, OWNER.id, { paging: false });
    expect(exported).not.toHaveProperty('status');
    expect(exported).not.toHaveProperty('page');
    expect(exported.ownerId).toBe(OWNER.id);
  });

  it('asks a board column for its stage, 50 at a time', () => {
    expect(boardColumnQuery('NEW', null, 2)).toEqual({
      stage: 'NEW',
      ownerId: undefined,
      page: 2,
      pageSize: 50,
    });
  });

  it('reads, sets and clears the owner in the URL, back to page 1', () => {
    expect(readOwnerParam(new URLSearchParams(`ownerId=${OWNER.id}`))).toBe(OWNER.id);
    expect(readOwnerParam(new URLSearchParams('ownerId=me'))).toBeNull();
    const set = withOwnerParam(new URLSearchParams('page=2&stage=WON'), OWNER.id);
    expect(set.get('ownerId')).toBe(OWNER.id);
    expect(set.get('stage')).toBe('WON');
    expect(set.has('page')).toBe(false);
    expect(withOwnerParam(set, null).has('ownerId')).toBe(false);
  });

  it('keeps the owner when switching between List and Board', () => {
    expect(opportunityPaths.boardFor(null)).toBe('/crm/opportunities/board');
    expect(opportunityPaths.listFor(OWNER.id)).toBe(`/crm/opportunities?ownerId=${OWNER.id}`);
  });
});

describe('opportunity form values', () => {
  it('starts as New, value 0, for a lead, owned by the logged-in user', () => {
    const values = emptyOpportunityValues(OWNER.id);
    expect(values.stage).toBe('NEW');
    expect(values.expectedValue).toBe('0');
    expect(values.partyType).toBe('lead');
    expect(values.ownerId).toBe(OWNER.id);
  });

  it('round-trips a saved opportunity', () => {
    const values = toOpportunityFormValues(DEAL);
    expect(values.partyType).toBe('customer');
    expect(values.customerId).toBe(CUSTOMER.id);
    expect(values.expectedCloseDate).toBe('2026-12-31');
    expect(toOpportunityRequest(values)).toEqual({
      title: DEAL.title,
      leadId: null,
      customerId: CUSTOMER.id,
      stage: 'PROPOSAL',
      expectedValue: '125000.50',
      expectedCloseDate: '2026-12-31',
      ownerId: OWNER.id,
      notes: '',
    });
  });

  it('sends only the chosen party; a party not chosen is null', () => {
    const values = { ...toOpportunityFormValues(DEAL), partyType: 'lead' as const };
    expect(toOpportunityRequest({ ...values, leadId: LEAD.id })).toMatchObject({
      leadId: LEAD.id,
      customerId: null,
    });
    expect(toOpportunityRequest({ ...values, leadId: '' })).toMatchObject({
      leadId: null,
      customerId: null,
    });
  });

  it('shows the missing-party message under the field on screen', () => {
    const message = 'Choose a lead or a customer (one of them).';
    expect(placePartyError({ leadId: message }, 'customer')).toEqual({ customerId: message });
    expect(placePartyError({ leadId: message }, 'lead')).toEqual({ leadId: message });
    expect(placePartyError({ customerId: 'x', title: 'y' }, 'lead')).toEqual({
      leadId: 'x',
      title: 'y',
    });
  });
});

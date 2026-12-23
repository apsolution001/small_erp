/**
 * Quotation rows of the audit trail → lead timeline events (pure, no database): kinds, links (none
 * once the quotation is gone), the number and key values, item lines never written out, unknown ids
 * never shown raw, and the ids a page needs names for.
 */
import { describe, expect, it } from 'vitest';
import { timelineReferences, toTimelineEvent } from './lead-timeline.format.js';
import type { TimelineAuditRow, TimelineLookups } from './lead-timeline.repo.js';

const LEAD = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const OTHER_LEAD = '1c0b5d9f-7d3a-4a8f-8e54-1a7b4d2e3f6c';
const USER = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const CUSTOMER = '4c5d6e7f-8a9b-4c0d-9e1f-3a4b5c6d7e8f';
const TERM = '7f8a9b0c-1d2e-4f3a-8b4c-6d7e8f9a0b1c';
const DRAFT = 'c2d3e4f5-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
const SENT = 'd3e4f5a6-7b8c-4d9e-8f0a-2b3c4d5e6f7a';
const DELETED = 'e4f5a6b7-8c9d-4e0f-9a1b-3c4d5e6f7a8b';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

const LOOKUPS: TimelineLookups = {
  users: new Map([[USER, 'Ravi Kumar']]),
  customers: new Map([[CUSTOMER, { code: 'CUS-0007', name: 'Acme' }]]),
  suppliers: new Map(),
  leads: new Map([
    [LEAD, 'Amit Shah'],
    [OTHER_LEAD, 'Neha Patel'],
  ]),
  contacts: new Map(),
  followUps: new Map(),
  stages: new Map(),
  paymentTerms: new Map([[TERM, 'Net 30']]),
  // A deleted quotation is absent; a draft has no number yet.
  quotations: new Map([
    [DRAFT, null],
    [SENT, 'QUO-1226-0004'],
  ]),
};

const AT = new Date('2026-12-23T10:15:00.000Z');

function row(
  action: string,
  entityId: string,
  changes: Record<string, unknown> | null,
): TimelineAuditRow {
  return {
    id: 'b1c2d3e4-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
    action: `sales.quotation.${action}`,
    entityType: 'quotation',
    entityId,
    changes,
    userId: USER,
    userName: 'Ravi Kumar',
    at: AT,
    atMicros: String(AT.getTime() * 1000),
  };
}

const event = (action: string, entityId: string, changes: Record<string, unknown> | null = null) =>
  toTimelineEvent(row(action, entityId, changes), LEAD, LOOKUPS);

const CREATED = {
  customerId: { to: CUSTOMER },
  paymentTermId: { to: TERM },
  leadId: { to: LEAD },
  lines: { to: [`${UNKNOWN} x 10 @ 150`, `${UNKNOWN} x 4 @ 12`] },
  grandTotal: { to: '1737.50' },
};

describe('quotation events', () => {
  it('created: linked, with the total and names; item lines only as a count', () => {
    const created = event('create', DRAFT, CREATED);
    expect(created).toMatchObject({
      kind: 'QUOTATION_CREATED',
      link: { type: 'QUOTATION', id: DRAFT },
      by: { id: USER, name: 'Ravi Kumar' },
    });
    expect(created?.title).toContain('₹1,737.50');
    expect(created?.details).toEqual(
      expect.arrayContaining([
        { label: 'Customer', from: null, to: 'CUS-0007 Acme' },
        { label: 'Payment term', from: null, to: 'Net 30' },
        { label: 'Items', from: null, to: '2' },
      ]),
    );
    expect(JSON.stringify(created?.details)).not.toContain(UNKNOWN);
  });

  it('changed: old and new values; an id without a name is never shown raw', () => {
    const changed = event('update', DRAFT, {
      leadId: { from: LEAD, to: OTHER_LEAD },
      paymentTermId: { from: TERM, to: UNKNOWN },
      lines: { from: ['a'], to: [`${UNKNOWN} x 1`] },
      grandTotal: { from: '100.00', to: '200.00' },
    });
    expect(changed).toMatchObject({
      kind: 'QUOTATION_UPDATED',
      link: { type: 'QUOTATION', id: DRAFT },
    });
    expect(changed?.details).toEqual(
      expect.arrayContaining([
        { label: 'Lead', from: 'Amit Shah', to: 'Neha Patel' },
        { label: 'Total', from: '₹100.00', to: '₹200.00' },
      ]),
    );
    expect(JSON.stringify([changed?.title, changed?.details])).not.toContain(UNKNOWN);
  });

  it('sent and cancelled carry the number (a cancel row has none of its own)', () => {
    const sent = event('post', SENT, {
      number: { to: 'QUO-1226-0004' },
      status: { from: 'DRAFT', to: 'SENT' },
    });
    const cancelled = event('cancel', SENT, { status: { from: 'SENT', to: 'CANCELLED' } });
    expect([sent?.kind, cancelled?.kind]).toEqual(['QUOTATION_SENT', 'QUOTATION_CANCELLED']);
    for (const shown of [sent, cancelled]) {
      expect(shown?.title).toContain('QUO-1226-0004');
      expect(shown?.link).toEqual({ type: 'QUOTATION', id: SENT });
    }
  });

  it('a save that also posted (posting not required) is one event with the number', () => {
    const posted = { number: { to: 'QUO-1226-0004' }, status: { to: 'SENT' } };
    expect(event('create', SENT, { ...CREATED, ...posted })).toMatchObject({
      kind: 'QUOTATION_CREATED',
      title: 'Quotation QUO-1226-0004 created and sent (₹1,737.50)',
    });
    const status = { from: 'DRAFT', to: 'SENT' };
    const notes = { from: null, to: 'Final' };
    expect(event('update', SENT, { notes, ...posted, status })).toMatchObject({
      kind: 'QUOTATION_SENT',
      title: 'Quotation QUO-1226-0004 changed and sent (Notes)',
      details: [{ label: 'Notes', from: null, to: 'Final' }],
    });
  });

  it('an edit of a sent quotation (its row has no status) is a plain change', () => {
    expect(event('update', SENT, { notes: { from: null, to: 'Later' } })).toMatchObject({
      kind: 'QUOTATION_UPDATED',
      title: 'Quotation changed (Notes)',
    });
  });

  it('a deleted draft has no link on any of its events', () => {
    const deleted = event('delete', DELETED, { deleted: { leadId: LEAD, customerId: CUSTOMER } });
    expect(deleted).toMatchObject({ kind: 'QUOTATION_DELETED', link: null });
    expect(event('create', DELETED, CREATED)).toMatchObject({
      kind: 'QUOTATION_CREATED',
      link: null,
    });
  });

  it('an export row, or an action it does not know, is not an event', () => {
    expect(event('export', DRAFT)).toBeNull();
    expect(event('other', DRAFT)).toBeNull();
  });
});

describe('timelineReferences', () => {
  it('collects the quotation and the payment terms, customers and leads its row names', () => {
    const refs = timelineReferences([
      row('create', DRAFT, CREATED),
      row('update', DRAFT, { leadId: { from: LEAD, to: OTHER_LEAD } }),
    ]);
    expect([...refs.quotations]).toEqual([DRAFT]);
    expect([...refs.paymentTerms]).toEqual([TERM]);
    expect([...refs.customers]).toEqual([CUSTOMER]);
    expect([...refs.leads].sort()).toEqual([LEAD, OTHER_LEAD].sort());
  });
});

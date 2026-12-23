/**
 * Lead timeline formatting (pure, no database): audit rows → plain-English events. Stage events
 * (owner 2026-12-23: LEAD_STAGE_CHANGED / LEAD_WON / LEAD_LOST), the lead's own changes, legacy
 * status rows, conversion, contact person and activity events, value display and the ids a page
 * needs names for. Opportunity rows are never shown.
 */
import { describe, expect, it } from 'vitest';
import {
  changeSentence,
  displayValue,
  formatIndiaDateTime,
  timelineReferences,
  toTimelineEvent,
} from './lead-timeline.format.js';
import type { TimelineAuditRow, TimelineLookups } from './lead-timeline.repo.js';

const LEAD = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const OTHER_LEAD = '1c0b5d9f-7d3a-4a8f-8e54-1a7b4d2e3f6c';
const USER = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const USER_2 = '3b4c5d6e-7f8a-4b9c-8d0e-2f3a4b5c6d7e';
const CUSTOMER = '4c5d6e7f-8a9b-4c0d-9e1f-3a4b5c6d7e8f';
const CONTACT = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const ACTIVITY = '6e7f8a9b-0c1d-4e2f-9a3b-5c6d7e8f9a0b';
const S_NEW = '7f8a9b0c-1d2e-4f3a-8b4c-6d7e8f9a0b1c';
const S_QUALIFIED = '8a9b0c1d-2e3f-4a4b-9c5d-7e8f9a0b1c2d';
const S_WON = '9b0c1d2e-3f4a-4b5c-8d6e-8f9a0b1c2d3e';
const S_LOST = 'a0c1d2e3-4a5b-4c6d-9e7f-9a0b1c2d3e4f';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

const LOOKUPS: TimelineLookups = {
  users: new Map([
    [USER, 'Ravi Kumar'],
    [USER_2, 'Meena Iyer'],
  ]),
  customers: new Map([[CUSTOMER, { code: 'CUS-0007', name: 'Acme' }]]),
  suppliers: new Map(),
  leads: new Map([
    [LEAD, 'Amit Shah'],
    [OTHER_LEAD, 'Neha Patel'],
  ]),
  contacts: new Map([[CONTACT, 'Seema Shah']]),
  followUps: new Map([[ACTIVITY, 'CALL']]),
  stages: new Map([
    [S_NEW, { name: 'New', kind: 'OPEN' }],
    [S_QUALIFIED, { name: 'Qualified', kind: 'OPEN' }],
    [S_WON, { name: 'Won', kind: 'WON' }],
    [S_LOST, { name: 'Lost', kind: 'LOST' }],
  ]),
  paymentTerms: new Map(),
  quotations: new Map(),
};

const AT = new Date('2026-12-23T10:15:00.000Z');

function row(overrides: Partial<TimelineAuditRow>): TimelineAuditRow {
  return {
    id: 'b1c2d3e4-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
    action: 'crm.lead.update',
    entityType: 'lead',
    entityId: LEAD,
    changes: null,
    userId: USER,
    userName: 'Ravi Kumar',
    at: AT,
    atMicros: String(AT.getTime() * 1000),
    ...overrides,
  };
}

const event = (overrides: Partial<TimelineAuditRow>) =>
  toTimelineEvent(row(overrides), LEAD, LOOKUPS);

describe('lead events', () => {
  it('created: "Lead created" with the first values in form order, empty ones and stamps left out', () => {
    const created = event({
      action: 'crm.lead.create',
      changes: {
        notes: { to: null },
        assignedTo: { to: USER },
        expectedValue: { to: '1250.00' },
        stageId: { to: S_NEW },
        source: { to: 'PHONE' },
        personName: { to: 'Amit Shah' },
        closedAt: { to: null },
        title: { to: 'MS rods' },
      },
    });
    expect(created).toEqual({
      id: 'b1c2d3e4-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
      at: AT.toISOString(),
      by: { id: USER, name: 'Ravi Kumar' },
      kind: 'LEAD_CREATED',
      title: 'Lead created',
      details: [
        { label: 'Title', from: null, to: 'MS rods' },
        { label: 'Person name', from: null, to: 'Amit Shah' },
        { label: 'Source', from: null, to: 'Phone' },
        { label: 'Stage', from: null, to: 'New' },
        { label: 'Expected value', from: null, to: '₹1,250.00' },
        { label: 'Assigned to', from: null, to: 'Ravi Kumar' },
      ],
      link: null,
    });
  });

  it('a stage move into an OPEN stage: "Stage changed from A to B", other fields as details', () => {
    const moved = event({
      changes: {
        stageId: { from: S_NEW, to: S_QUALIFIED },
        notes: { from: null, to: 'Called twice' },
      },
    });
    expect(moved).toMatchObject({
      kind: 'LEAD_STAGE_CHANGED',
      title: 'Stage changed from New to Qualified',
      details: [{ label: 'Notes', from: null, to: 'Called twice' }],
    });
  });

  it('a board move into Won is "Marked as won", into Lost "Marked as lost" (closed_at hidden)', () => {
    const won = event({
      action: 'crm.lead.stage',
      changes: { stageId: { from: S_QUALIFIED, to: S_WON }, closedAt: { from: null, to: 'x' } },
    });
    expect(won).toMatchObject({ kind: 'LEAD_WON', title: 'Marked as won', details: [] });
    const lost = event({
      action: 'crm.lead.stage',
      changes: { stageId: { from: S_WON, to: S_LOST } },
    });
    expect(lost).toMatchObject({ kind: 'LEAD_LOST', title: 'Marked as lost', details: [] });
  });

  it('a move to a stage no longer found names it "Unknown stage", never the id', () => {
    const moved = event({ changes: { stageId: { from: S_NEW, to: UNKNOWN } } });
    expect(moved).toMatchObject({
      kind: 'LEAD_STAGE_CHANGED',
      title: 'Stage changed from New to Unknown stage',
    });
    expect(JSON.stringify(moved)).not.toContain(UNKNOWN.slice(0, 8));
  });

  it('a save without a stage change is "details changed": one field as a sentence, several listed', () => {
    expect(event({ changes: { mobile: { from: null, to: '9876543210' } } })).toMatchObject({
      kind: 'LEAD_UPDATED',
      title: 'Mobile set to 9876543210',
    });
    expect(
      event({
        changes: {
          notes: { from: 'a', to: 'b' },
          mobile: { from: '9876543210', to: null },
          stageId: { from: S_NEW, to: S_NEW },
        },
      }),
    ).toMatchObject({
      kind: 'LEAD_UPDATED',
      title: 'Lead details changed (Mobile, Notes)',
      details: [
        { label: 'Mobile', from: '9876543210', to: null },
        { label: 'Notes', from: 'a', to: 'b' },
      ],
    });
  });

  it('an older row keeps its lead status (before the stages)', () => {
    expect(event({ changes: { status: { from: 'NEW', to: 'CONTACTED' } } })).toMatchObject({
      kind: 'LEAD_UPDATED',
      title: 'Status changed from New to Contacted',
    });
  });

  it('converted: names the customer and links it (new rows and older rows)', () => {
    expect(
      event({ action: 'crm.lead.convert', changes: { customerId: { from: null, to: CUSTOMER } } }),
    ).toMatchObject({
      kind: 'LEAD_CONVERTED',
      title: 'Converted to customer CUS-0007 Acme',
      details: [],
      link: { type: 'CUSTOMER', id: CUSTOMER },
    });
    expect(
      event({
        action: 'crm.lead.convert',
        changes: {
          status: { from: 'NEW', to: 'CONVERTED' },
          convertedCustomerId: { from: null, to: CUSTOMER },
        },
      }),
    ).toMatchObject({
      title: 'Converted to customer CUS-0007 Acme',
      details: [{ label: 'Status', from: 'New', to: 'Converted' }],
      link: { type: 'CUSTOMER', id: CUSTOMER },
    });
    expect(
      event({ action: 'crm.lead.convert', changes: { customerId: { from: null, to: UNKNOWN } } }),
    ).toMatchObject({ title: 'Converted to a customer' });
  });

  it('a row without a user is a system change (by: null)', () => {
    expect(
      event({ userId: null, userName: null, changes: { notes: { from: null, to: 'x' } } }),
    ).toMatchObject({ by: null });
  });

  it('never shows an opportunity row or an unknown action', () => {
    expect(event({ entityType: 'opportunity', action: 'crm.opportunity.update' })).toBeNull();
    expect(event({ entityType: 'opportunity', action: 'crm.opportunity.create' })).toBeNull();
    expect(event({ action: 'crm.lead.export' })).toBeNull();
  });
});

describe('contact person and activity events', () => {
  const contact = (overrides: Partial<TimelineAuditRow>) =>
    event({ entityType: 'contact', entityId: CONTACT, ...overrides });
  const activity = (overrides: Partial<TimelineAuditRow>) =>
    event({ entityType: 'follow_up', entityId: ACTIVITY, ...overrides });

  it('a person added, changed, removed and restored, linked to the person', () => {
    expect(
      contact({
        action: 'crm.contact.create',
        changes: {
          name: { to: 'Seema Shah' },
          leadId: { to: LEAD },
          designation: { to: 'Accounts' },
        },
      }),
    ).toMatchObject({
      kind: 'CONTACT_PERSON_ADDED',
      title: 'Contact person Seema Shah added',
      details: [{ label: 'Designation', from: null, to: 'Accounts' }],
      link: { type: 'CONTACT_PERSON', id: CONTACT },
    });
    expect(
      contact({
        action: 'crm.contact.update',
        changes: { mobile: { from: null, to: '9123456780' } },
      }),
    ).toMatchObject({ kind: 'CONTACT_PERSON_UPDATED', title: 'Contact person Seema Shah changed' });
    expect(contact({ action: 'crm.contact.deactivate' })).toMatchObject({
      kind: 'CONTACT_PERSON_REMOVED',
      title: 'Contact person Seema Shah removed',
    });
    expect(contact({ action: 'crm.contact.activate' })).toMatchObject({
      kind: 'CONTACT_PERSON_RESTORED',
    });
  });

  it('a person moved to the new customer, and moved here from another lead', () => {
    expect(
      contact({
        action: 'crm.contact.update',
        changes: { leadId: { from: LEAD, to: null }, customerId: { from: null, to: CUSTOMER } },
      }),
    ).toMatchObject({
      kind: 'CONTACT_PERSON_MOVED',
      title: 'Contact person Seema Shah moved to customer CUS-0007 Acme',
    });
    expect(
      contact({
        action: 'crm.contact.update',
        changes: { leadId: { from: OTHER_LEAD, to: LEAD } },
      }),
    ).toMatchObject({
      kind: 'CONTACT_PERSON_MOVED',
      title: 'Contact person Seema Shah moved here from lead Neha Patel',
    });
  });

  it('an activity planned (due in India time, assignee), done, cancelled, rescheduled', () => {
    const due = formatIndiaDateTime('2026-12-24T05:30:00.000Z');
    expect(due).toBe('24 Dec 2026, 11:00');
    expect(
      activity({
        action: 'crm.followUp.create',
        changes: {
          type: { to: 'CALL' },
          leadId: { to: LEAD },
          dueAt: { to: '2026-12-24T05:30:00.000Z' },
          assignedTo: { to: USER_2 },
          status: { to: 'PLANNED' },
          notes: { to: 'Ask for the PO' },
        },
      }),
    ).toMatchObject({
      kind: 'ACTIVITY_PLANNED',
      title: 'Call planned for 24 Dec 2026, 11:00 (Meena Iyer)',
      details: [{ label: 'Notes', from: null, to: 'Ask for the PO' }],
      link: { type: 'ACTIVITY', id: ACTIVITY },
    });
    expect(
      activity({
        action: 'crm.followUp.update',
        changes: { status: { from: 'PLANNED', to: 'DONE' }, outcome: { from: null, to: 'Sent' } },
      }),
    ).toMatchObject({
      kind: 'ACTIVITY_DONE',
      title: 'Call marked done',
      details: [{ label: 'Outcome', from: null, to: 'Sent' }],
    });
    expect(
      activity({
        action: 'crm.followUp.update',
        changes: { status: { from: 'PLANNED', to: 'CANCELLED' } },
      }),
    ).toMatchObject({ kind: 'ACTIVITY_CANCELLED', title: 'Call cancelled' });
    expect(
      activity({
        action: 'crm.followUp.update',
        changes: { dueAt: { from: '2026-12-24T05:30:00.000Z', to: '2026-12-25T05:30:00.000Z' } },
      }),
    ).toMatchObject({ kind: 'ACTIVITY_UPDATED', title: 'Call rescheduled to 25 Dec 2026, 11:00' });
  });
});

describe('values and sentences', () => {
  it('shows names and labels, never raw ids', () => {
    expect(displayValue('user', UNKNOWN, LOOKUPS)).toBe('Unknown user');
    expect(displayValue('customer', UNKNOWN, LOOKUPS)).toBe('Unknown customer');
    expect(displayValue('stage', S_WON, LOOKUPS)).toBe('Won');
    expect(displayValue('stage', UNKNOWN, LOOKUPS)).toBe('Unknown stage');
    expect(displayValue({ labels: { A: 'Alpha' } }, 'B', LOOKUPS)).toBe('Unknown');
    expect(displayValue('yesNo', true, LOOKUPS)).toBe('Yes');
    expect(displayValue('date', '2027-01-31', LOOKUPS)).toBe('31 Jan 2027');
    expect(displayValue('money', '125000.5', LOOKUPS)).toBe('₹1,25,000.50');
    expect(displayValue('text', { nested: true }, LOOKUPS)).toBeNull();
    expect(displayValue('text', '', LOOKUPS)).toBeNull();
    expect(displayValue('text', 'x'.repeat(600), LOOKUPS)).toHaveLength(500);
  });

  it('builds the one-change sentence (assignee wording, long values only named)', () => {
    expect(changeSentence({ label: 'Assigned to', from: null, to: 'Ravi' })).toBe(
      'Assigned to Ravi',
    );
    expect(changeSentence({ label: 'Assigned to', from: 'Ravi', to: null })).toBe(
      'Assignee removed (was Ravi)',
    );
    expect(changeSentence({ label: 'Assigned to', from: 'Ravi', to: 'Meena' })).toBe(
      'Reassigned from Ravi to Meena',
    );
    expect(changeSentence({ label: 'Notes', from: 'old', to: null })).toBe(
      'Notes cleared (was old)',
    );
    expect(changeSentence({ label: 'Notes', from: null, to: 'n'.repeat(61) })).toBe(
      'Notes changed',
    );
  });

  it('collects every id a page needs a name for (stages included)', () => {
    const refs = timelineReferences([
      row({
        changes: {
          stageId: { from: S_NEW, to: S_WON },
          assignedTo: { from: USER, to: USER_2 },
          customerId: { from: null, to: CUSTOMER },
        },
      }),
      row({
        action: 'crm.lead.convert',
        changes: { convertedCustomerId: { from: null, to: CUSTOMER } },
      }),
      row({
        entityType: 'contact',
        entityId: CONTACT,
        changes: { leadId: { from: LEAD, to: '' } },
      }),
      row({ entityType: 'follow_up', entityId: ACTIVITY, changes: null }),
    ]);
    expect([...refs.stages].sort()).toEqual([S_NEW, S_WON].sort());
    expect([...refs.users].sort()).toEqual([USER, USER_2].sort());
    expect([...refs.customers]).toEqual([CUSTOMER]);
    expect([...refs.leads]).toEqual([LEAD]);
    expect([...refs.contacts]).toEqual([CONTACT]);
    expect([...refs.followUps]).toEqual([ACTIVITY]);
  });
});

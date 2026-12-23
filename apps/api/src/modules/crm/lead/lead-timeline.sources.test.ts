/**
 * When a related record belonged to the lead (pure): the membership windows built from the audit
 * trail's `leadId` changes, so the timeline shows a contact person's or an activity's rows only
 * while it was the lead's (incl. the rows that moved it in and out).
 */
import { describe, expect, it } from 'vitest';
import {
  membershipOf,
  TIMELINE_CHILD_SOURCES,
  windowsOf,
  type LeadLinkChange,
} from './lead-timeline.sources.js';

const LEAD = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const OTHER = '1c0b5d9f-7d3a-4a8f-8e54-1a7b4d2e3f6c';
const PERSON = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const ACTIVITY = '6e7f8a9b-0c1d-4e2f-9a3b-5c6d7e8f9a0b';
const QUOTATION = 'c2d3e4f5-6a7b-4c8d-9e0f-1a2b3c4d5e6f';

function change(
  atMicros: string,
  from: string | null,
  to: string | null,
  overrides: Partial<LeadLinkChange> = {},
): LeadLinkChange {
  return {
    entityType: 'contact',
    entityId: PERSON,
    atMicros,
    isCreate: false,
    from,
    to,
    ...overrides,
  };
}

const created = (atMicros: string, to: string) => change(atMicros, null, to, { isCreate: true });

describe('windowsOf', () => {
  it('created in the lead and still there: one window without bounds', () => {
    expect(windowsOf(LEAD, [created('100', LEAD)], true)).toEqual([{ from: null, until: null }]);
  });

  it('created in the lead, then moved away (convert): shown until the move', () => {
    expect(windowsOf(LEAD, [created('100', LEAD), change('300', LEAD, null)], false)).toEqual([
      { from: null, until: '300' },
    ]);
  });

  it('created elsewhere, moved in: shown from the move on', () => {
    expect(windowsOf(LEAD, [change('200', OTHER, LEAD)], true)).toEqual([
      { from: '200', until: null },
    ]);
  });

  it('in, out and in again: two windows', () => {
    const changes = [created('100', LEAD), change('200', LEAD, OTHER), change('400', OTHER, LEAD)];
    expect(windowsOf(LEAD, changes, true)).toEqual([
      { from: null, until: '200' },
      { from: '400', until: null },
    ]);
  });

  it('leaving without a recorded entry: it belonged to the lead since it existed', () => {
    expect(windowsOf(LEAD, [change('500', LEAD, OTHER)], false)).toEqual([
      { from: null, until: '500' },
    ]);
  });

  it('linked now without any trail row: shown whole; after a recorded exit: from the exit on', () => {
    expect(windowsOf(LEAD, [], true)).toEqual([{ from: null, until: null }]);
    expect(windowsOf(LEAD, [change('500', LEAD, OTHER)], true)).toEqual([
      { from: null, until: '500' },
      { from: '500', until: null },
    ]);
  });

  it('orders the changes by exact microseconds (beyond float precision), whatever the input order', () => {
    // 2^53 + 1 and 2^53 + 2: equal as JS numbers, different as BigInt.
    const early = '9007199254740993';
    const late = '9007199254740994';
    expect(windowsOf(LEAD, [change(late, LEAD, OTHER), change(early, OTHER, LEAD)], false)).toEqual(
      [{ from: early, until: late }],
    );
  });

  it('a change that keeps the lead (from = to) neither opens nor closes a window', () => {
    expect(windowsOf(LEAD, [created('100', LEAD), change('200', LEAD, LEAD)], true)).toEqual([
      { from: null, until: null },
    ]);
  });
});

describe('membershipOf', () => {
  it('records that were always the lead’s are "whole"; the rest get windows, per kind', () => {
    const activityCreated: LeadLinkChange = {
      ...created('150', LEAD),
      entityType: 'follow_up',
      entityId: ACTIVITY,
    };
    const membership = membershipOf(
      LEAD,
      [created('100', LEAD), change('300', LEAD, null), activityCreated],
      [{ entityType: 'follow_up', entityId: ACTIVITY }],
    );
    expect([...membership.whole.entries()]).toEqual([['follow_up', [ACTIVITY]]]);
    expect(membership.windows).toEqual([
      { entityType: 'contact', entityId: PERSON, fromMicros: null, untilMicros: '300' },
    ]);
  });

  it('a deleted draft quotation: shown up to and including its delete row', () => {
    const quotation = { entityType: 'quotation', entityId: QUOTATION } as const;
    const deleted = change('300', LEAD, null, quotation);
    const window = { ...quotation, fromMicros: null, untilMicros: '300' };
    expect(membershipOf(LEAD, [{ ...created('100', LEAD), ...quotation }, deleted], [])).toEqual({
      whole: new Map(),
      windows: [window],
    });
    // Linked before the trail recorded it: the delete row alone still shows its history.
    expect(membershipOf(LEAD, [deleted], []).windows).toEqual([window]);
  });

  it('a current member with no trail row is whole; nothing linked → nothing shown', () => {
    expect([
      ...membershipOf(LEAD, [], [{ entityType: 'contact', entityId: PERSON }]).whole.entries(),
    ]).toEqual([['contact', [PERSON]]]);
    const empty = membershipOf(LEAD, [], []);
    expect(empty.whole.size).toBe(0);
    expect(empty.windows).toEqual([]);
  });
});

describe('TIMELINE_CHILD_SOURCES', () => {
  it('shows contact persons, activities and quotations, each with its own view right, nothing else', () => {
    expect(TIMELINE_CHILD_SOURCES.map((source) => [source.type, source.permission])).toEqual([
      ['contact', 'crm.contact.view'],
      ['follow_up', 'crm.followUp.view'],
      ['quotation', 'sales.quotation.view'],
    ]);
    const actions = TIMELINE_CHILD_SOURCES.flatMap((source) => source.actions);
    expect(actions.some((action) => action.includes('opportunity'))).toBe(false);
    expect(actions).not.toContain('sales.quotation.export');
  });
});

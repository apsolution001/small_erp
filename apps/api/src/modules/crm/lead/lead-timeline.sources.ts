/**
 * What the lead timeline reads from the audit trail, and WHEN each related record belonged to the
 * lead (pure, so it is unit-testable without a database).
 *
 * Sources: the lead's own rows (`entity_type = 'lead'`: create, update, stage move on the board,
 * convert) plus its contact persons, activities (follow-ups) and quotations. Opportunities were
 * merged into leads (owner, 2026-12-23); their old audit rows are not shown. A related record can
 * change lead over time:
 * - a contact person is MOVED to the new customer on "Convert to customer", and CRM → Contact
 *   Persons can change any person's owner;
 * - an activity can be re-pointed to another lead or a customer on edit;
 * - a quotation can be linked to a lead, re-pointed or unlinked while it may be edited, and a
 *   draft can be deleted.
 * Every such change writes `changes.leadId = { from, to }` (and a create writes `{ to }`), so the
 * trail itself says when a record joined and left this lead. `membershipOf` turns those changes
 * into time windows, so the timeline shows a record's rows only while it belonged to the lead,
 * including the row that moved it in and the row that moved it out ("moved to customer …").
 *
 * A deleted draft quotation has no row left to say which lead it was on. Its delete row does
 * (`changes.deleted.leadId`), so that row counts as the quotation LEAVING the lead: its history up
 * to and including the delete is still shown. Quotations linked by migration 0050 have no `leadId`
 * in their older rows: being linked now (or when deleted or re-pointed) shows their whole trail.
 *
 * The entity types and action names are the ones the CRM services write (`ENTITY` and
 * `writeAudit` in contact-persons.ts, contact.service.ts, follow-up.service.ts, lead.service.ts,
 * quotation.service.ts). Keep them in step with those services.
 */
import type { PermissionKey } from '@erp/shared';

export const LEAD_ENTITY = 'lead';

export const LEAD_ACTIONS = [
  'crm.lead.create',
  'crm.lead.update',
  'crm.lead.stage',
  'crm.lead.convert',
] as const;

export type TimelineChildType = 'contact' | 'follow_up' | 'quotation';

export interface TimelineChildSource {
  type: TimelineChildType;
  /** Events of this kind are shown only to a user who may also view that screen. */
  permission: PermissionKey;
  /** Every action whose row may appear on the timeline. */
  actions: readonly string[];
  /** The actions that say a record joined or left a lead (create, update, a draft's delete). */
  linkActions: readonly string[];
}

export const TIMELINE_CHILD_SOURCES: readonly TimelineChildSource[] = [
  {
    type: 'contact',
    permission: 'crm.contact.view',
    actions: [
      'crm.contact.create',
      'crm.contact.update',
      'crm.contact.deactivate',
      'crm.contact.activate',
    ],
    linkActions: ['crm.contact.create', 'crm.contact.update'],
  },
  {
    type: 'follow_up',
    permission: 'crm.followUp.view',
    actions: ['crm.followUp.create', 'crm.followUp.update'],
    linkActions: ['crm.followUp.create', 'crm.followUp.update'],
  },
  {
    type: 'quotation',
    permission: 'sales.quotation.view',
    // `sales.quotation.export` is about a list, not about one quotation: never shown.
    actions: [
      'sales.quotation.create',
      'sales.quotation.update',
      'sales.quotation.post',
      'sales.quotation.cancel',
      'sales.quotation.delete',
    ],
    linkActions: ['sales.quotation.create', 'sales.quotation.update', 'sales.quotation.delete'],
  },
];

/** One audit row that linked a record to the lead or took it away (a delete takes it away). */
export interface LeadLinkChange {
  entityType: TimelineChildType;
  entityId: string;
  /** The row's time in microseconds since 1970 UTC (decimal text, exact). */
  atMicros: string;
  /** True for a create row (the record did not exist before it). */
  isCreate: boolean;
  /**
   * `changes.leadId.from` / `.to` as stored (null when absent or empty). A delete row has
   * `from` = the lead the record was on (`changes.deleted.leadId`) and `to` = null.
   */
  from: string | null;
  to: string | null;
}

/** A record currently linked to the lead (its table's `lead_id`). */
export interface CurrentMember {
  entityType: TimelineChildType;
  entityId: string;
}

/** Rows of `entityId` from `fromMicros` to `untilMicros`, both inclusive; null = no bound. */
export interface MembershipWindow {
  entityType: TimelineChildType;
  entityId: string;
  fromMicros: string | null;
  untilMicros: string | null;
}

export interface LeadMembership {
  /** Records that belonged to the lead for their whole life: every row of theirs is shown. */
  whole: ReadonlyMap<TimelineChildType, readonly string[]>;
  /** Records that joined or left the lead: only the rows inside their windows are shown. */
  windows: readonly MembershipWindow[];
}

interface Window {
  from: string | null;
  until: string | null;
}

const byTime = (a: LeadLinkChange, b: LeadLinkChange): number => {
  const left = BigInt(a.atMicros);
  const right = BigInt(b.atMicros);
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

/** The windows of ONE record, from its link changes in time order. */
export function windowsOf(
  leadId: string,
  changes: readonly LeadLinkChange[],
  isCurrent: boolean,
): Window[] {
  const windows: Window[] = [];
  // undefined: not inside the lead; { from }: inside since `from` (null = since it existed).
  let open: { from: string | null } | undefined;
  for (const change of [...changes].sort(byTime)) {
    const enters = change.to === leadId && change.from !== leadId;
    const leaves = change.from === leadId && change.to !== leadId;
    if (enters && open === undefined) {
      open = { from: change.isCreate ? null : change.atMicros };
    } else if (leaves) {
      // Leaving without a recorded entry: it belonged to the lead since it existed.
      windows.push({ from: open?.from ?? null, until: change.atMicros });
      open = undefined;
    }
  }
  if (open !== undefined) windows.push({ from: open.from, until: null });
  const last = windows.at(-1);
  // Linked now but the trail does not show it (no audit row of the link): show from the last exit.
  if (isCurrent && last?.until !== null) {
    windows.push({ from: last?.until ?? null, until: null });
  }
  return windows;
}

const keyOf = (type: TimelineChildType, id: string): string => `${type}:${id}`;

/** Every record that ever belonged to the lead, with the windows its rows are shown in. */
export function membershipOf(
  leadId: string,
  changes: readonly LeadLinkChange[],
  current: readonly CurrentMember[],
): LeadMembership {
  const records = new Map<
    string,
    CurrentMember & { changes: LeadLinkChange[]; current: boolean }
  >();
  const record = (type: TimelineChildType, id: string) => {
    const key = keyOf(type, id);
    const found = records.get(key);
    if (found) return found;
    const created = { entityType: type, entityId: id, changes: [], current: false };
    records.set(key, created);
    return created;
  };
  for (const change of changes) record(change.entityType, change.entityId).changes.push(change);
  for (const member of current) record(member.entityType, member.entityId).current = true;

  const whole = new Map<TimelineChildType, string[]>();
  const windows: MembershipWindow[] = [];
  for (const item of records.values()) {
    const found = windowsOf(leadId, item.changes, item.current);
    const [only] = found;
    if (found.length === 1 && only?.from === null && only.until === null) {
      const ids = whole.get(item.entityType) ?? [];
      ids.push(item.entityId);
      whole.set(item.entityType, ids);
      continue;
    }
    for (const window of found) {
      windows.push({
        entityType: item.entityType,
        entityId: item.entityId,
        fromMicros: window.from,
        untilMicros: window.until,
      });
    }
  }
  return { whole, windows };
}

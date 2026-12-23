/**
 * Audit rows → lead timeline events (contract `crm/lead-timeline.ts`). Pure: the rows and the
 * names they need come in, plain-English events go out, so it is unit-testable without a database.
 *
 * - Values are shown with the labels of the fixed lists (LEAD_SOURCES, FOLLOW_UP_TYPES …) and the
 *   names of users, customers, suppliers, payment terms, leads and lead stages (inactive stages
 *   too); an id that no longer resolves is shown as "Unknown user" (etc.), never as the raw id.
 * - A lead save or board move that changes the stage is a stage event (owner, 2026-12-23): into a
 *   WON stage "Marked as won", into a LOST stage "Marked as lost", else "Stage changed from A to
 *   B"; the other changed fields are its details. Rows written before leads and opportunities
 *   merged keep showing their lead status (`LEGACY_LEAD_STATUSES`) and converted customer;
 *   opportunity rows are no longer read (lead-timeline.sources.ts).
 * - A quotation event links to the quotation only while it exists (a deleted draft has no page).
 *   Its item lines are never written out: "Items: 2" when created, "Items: Changed" after an edit.
 *   When the company does not require posting, one row holds the save AND the posting (its `status`
 *   goes to SENT): "Quotation QUO-1226-0004 created and sent (…)" / "… changed and sent (…)".
 * - Only the fields listed in `*_FIELDS` are shown, in form order. Derived stamps (`completedAt`,
 *   `closedAt`) and any field not listed are left out.
 * - Times: `at` is ISO (the browser shows it in the user's zone). The only time inside a title is
 *   an activity's due time, shown in India time (`FOLLOW_UP_DAY_TIME_ZONE`, the zone of the
 *   follow-up due-day filters).
 */
import {
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_TYPES,
  LEAD_SOURCES,
  type LeadTimelineDetail,
  type LeadTimelineEvent,
  type LeadTimelineEventKind,
  type LeadTimelineLink,
} from '@erp/shared';
import { formatAmount, formatDate } from '../../../core/pdf/print-format.js';
import { FOLLOW_UP_DAY_TIME_ZONE } from '../follow-up/follow-up.repo.js';
import type {
  TimelineAuditRow,
  TimelineLookups,
  TimelineReferences,
} from './lead-timeline.repo.js';

// ---------- fields and values ----------

type Labels = Readonly<Record<string, string>>;
type FieldKind =
  | 'text'
  | 'user'
  | 'customer'
  | 'supplier'
  | 'lead'
  | 'stage'
  | 'paymentTerm'
  | 'itemLines'
  | 'dateTime'
  | 'date'
  | 'money'
  | 'yesNo'
  | { labels: Labels };

interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
}

/** The lead status of rows written before the stages (removed 2026-12-23); shown as it was. */
const LEGACY_LEAD_STATUSES: Labels = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  LOST: 'Lost',
  CONVERTED: 'Converted',
};

const LEAD_FIELDS: readonly FieldSpec[] = [
  { key: 'title', label: 'Title', kind: 'text' },
  { key: 'personName', label: 'Person name', kind: 'text' },
  { key: 'companyName', label: 'Company name', kind: 'text' },
  { key: 'mobile', label: 'Mobile', kind: 'text' },
  { key: 'email', label: 'Email', kind: 'text' },
  { key: 'source', label: 'Source', kind: { labels: LEAD_SOURCES } },
  { key: 'stageId', label: 'Stage', kind: 'stage' },
  { key: 'status', label: 'Status', kind: { labels: LEGACY_LEAD_STATUSES } },
  { key: 'customerId', label: 'Customer', kind: 'customer' },
  { key: 'expectedValue', label: 'Expected value', kind: 'money' },
  { key: 'expectedCloseDate', label: 'Expected close date', kind: 'date' },
  { key: 'assignedTo', label: 'Assigned to', kind: 'user' },
  { key: 'notes', label: 'Notes', kind: 'text' },
];

const CONTACT_FIELDS: readonly FieldSpec[] = [
  { key: 'name', label: 'Name', kind: 'text' },
  { key: 'designation', label: 'Designation', kind: 'text' },
  { key: 'mobile', label: 'Mobile', kind: 'text' },
  { key: 'email', label: 'Email', kind: 'text' },
  { key: 'isPrimary', label: 'Primary', kind: 'yesNo' },
];

const FOLLOW_UP_FIELDS: readonly FieldSpec[] = [
  { key: 'type', label: 'Type', kind: { labels: FOLLOW_UP_TYPES } },
  { key: 'leadId', label: 'Lead', kind: 'lead' },
  { key: 'customerId', label: 'Customer', kind: 'customer' },
  { key: 'dueAt', label: 'Due', kind: 'dateTime' },
  { key: 'assignedTo', label: 'Assigned to', kind: 'user' },
  { key: 'status', label: 'Status', kind: { labels: FOLLOW_UP_STATUSES } },
  { key: 'outcome', label: 'Outcome', kind: 'text' },
  { key: 'notes', label: 'Notes', kind: 'text' },
];

/** Labels of the quotation form; `grandTotal` is computed by the API from the lines. */
const QUOTATION_FIELDS: readonly FieldSpec[] = [
  { key: 'customerId', label: 'Customer', kind: 'customer' },
  { key: 'documentDate', label: 'Date', kind: 'date' },
  { key: 'validUntil', label: 'Valid until', kind: 'date' },
  { key: 'paymentTermId', label: 'Payment term', kind: 'paymentTerm' },
  { key: 'leadId', label: 'Lead', kind: 'lead' },
  { key: 'lines', label: 'Items', kind: 'itemLines' },
  { key: 'grandTotal', label: 'Total', kind: 'money' },
  { key: 'notes', label: 'Notes', kind: 'text' },
];

/** The owner columns of a contact person (shown in the "moved" title, not as details). */
const CONTACT_OWNER_KEYS = ['customerId', 'supplierId', 'leadId'] as const;

/** Longest text value shown in a detail; longer notes end with "…". */
const DETAIL_TEXT_MAX = 500;
/** A one-field change names its values in the title only when both are this short. */
const TITLE_VALUE_MAX = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `changes[key]` as `{ from, to }` (a created field has no `from`), or null when absent. */
function entryOf(
  changes: Record<string, unknown> | null,
  key: string,
): { from: unknown; to: unknown } | null {
  const entry = changes?.[key];
  return isRecord(entry) ? { from: entry.from ?? null, to: entry.to ?? null } : null;
}

/** A stored scalar as text; anything else (an object, an array) is not shown. */
function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const DATE_TIME_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: FOLLOW_UP_DAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** An ISO instant → "24 Dec 2026, 11:00" in India time; null when not a valid instant. */
export function formatIndiaDateTime(iso: string): string | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    DATE_TIME_PARTS.formatToParts(instant).find((p) => p.type === type)?.value ?? '';
  const day = safeFormat(() => formatDate(`${part('year')}-${part('month')}-${part('day')}`));
  return day === null ? null : `${day}, ${part('hour')}:${part('minute')}`;
}

/** A formatter that throws on unexpected input (print-format helpers) → null instead. */
function safeFormat(format: () => string | null): string | null {
  try {
    return format();
  } catch {
    return null;
  }
}

function partyName(party: { code: string; name: string } | undefined): string | null {
  return party === undefined ? null : `${party.code} ${party.name}`;
}

function referenceValue(kind: FieldKind, id: string, lookups: TimelineLookups): string {
  switch (kind) {
    case 'user':
      return lookups.users.get(id) ?? 'Unknown user';
    case 'customer':
      return partyName(lookups.customers.get(id)) ?? 'Unknown customer';
    case 'supplier':
      return partyName(lookups.suppliers.get(id)) ?? 'Unknown supplier';
    case 'stage':
      return lookups.stages.get(id)?.name ?? 'Unknown stage';
    case 'paymentTerm':
      return lookups.paymentTerms.get(id) ?? 'Unknown payment term';
    default:
      return lookups.leads.get(id) ?? 'Unknown lead';
  }
}

/** A stored value → the text the user sees (null = empty). */
export function displayValue(
  kind: FieldKind,
  value: unknown,
  lookups: TimelineLookups,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  const scalar = scalarText(value);
  if (scalar === null) return null;
  if (typeof kind === 'object') return kind.labels[scalar] ?? 'Unknown';
  switch (kind) {
    case 'yesNo':
      return value === true ? 'Yes' : 'No';
    case 'dateTime':
      return typeof value === 'string' ? formatIndiaDateTime(value) : null;
    case 'date':
      return typeof value === 'string' ? (safeFormat(() => formatDate(value)) ?? value) : null;
    case 'money':
      return typeof value === 'string'
        ? `₹${safeFormat(() => formatAmount(value)) ?? value}`
        : null;
    case 'text':
      return clip(scalar, DETAIL_TEXT_MAX);
    default:
      return typeof value === 'string' ? referenceValue(kind, value, lookups) : null;
  }
}

/** Item lines without their content: how many on a created document, else only that they changed. */
function itemLinesDetail(
  label: string,
  entry: { from: unknown; to: unknown },
): LeadTimelineDetail | null {
  if (!Array.isArray(entry.to)) return null;
  const to = entry.from === null ? String(entry.to.length) : 'Changed';
  return { label, from: null, to };
}

/** The changed (or first) values of `fields` present in `changes`, in form order. */
function detailsOf(
  changes: Record<string, unknown> | null,
  fields: readonly FieldSpec[],
  lookups: TimelineLookups,
  skip: readonly string[] = [],
): LeadTimelineDetail[] {
  const details: LeadTimelineDetail[] = [];
  for (const field of fields) {
    if (skip.includes(field.key)) continue;
    const entry = entryOf(changes, field.key);
    if (entry === null) continue;
    if (field.kind === 'itemLines') {
      const items = itemLinesDetail(field.label, entry);
      if (items !== null) details.push(items);
      continue;
    }
    const from = displayValue(field.kind, entry.from, lookups);
    const to = displayValue(field.kind, entry.to, lookups);
    if (from === to) continue;
    details.push({ label: field.label, from, to });
  }
  return details;
}

/** One detail as a sentence: "Status changed from New to Contacted". */
export function changeSentence(detail: LeadTimelineDetail): string {
  const { label, from, to } = detail;
  const short = (from ?? '').length <= TITLE_VALUE_MAX && (to ?? '').length <= TITLE_VALUE_MAX;
  if (!short) return `${label} changed`;
  if (label === 'Assigned to') {
    if (from === null) return `Assigned to ${to ?? ''}`;
    if (to === null) return `Assignee removed (was ${from})`;
    return `Reassigned from ${from} to ${to}`;
  }
  if (from === null) return `${label} set to ${to ?? ''}`;
  if (to === null) return `${label} cleared (was ${from})`;
  return `${label} changed from ${from} to ${to}`;
}

/** "Lead details changed (Mobile, Notes)" for several changes, the sentence for one. */
function changesTitle(subject: string, details: readonly LeadTimelineDetail[]): string {
  const [only] = details;
  if (details.length === 1 && only !== undefined) return changeSentence(only);
  if (details.length === 0) return `${subject} changed`;
  return `${subject} changed (${details.map((detail) => detail.label).join(', ')})`;
}

// ---------- events ----------

type EventBody = Pick<LeadTimelineEvent, 'kind' | 'title' | 'details' | 'link'>;

interface FormatInput {
  row: TimelineAuditRow;
  leadId: string;
  lookups: TimelineLookups;
}

function body(
  kind: LeadTimelineEventKind,
  title: string,
  details: LeadTimelineDetail[],
  link: LeadTimelineLink | null,
): EventBody {
  return { kind, title, details, link };
}

function leadEvent(input: FormatInput): EventBody | null {
  const { row, lookups } = input;
  switch (row.action) {
    case 'crm.lead.create':
      return body(
        'LEAD_CREATED',
        'Lead created',
        detailsOf(row.changes, LEAD_FIELDS, lookups),
        null,
      );
    case 'crm.lead.update':
    case 'crm.lead.stage':
      return leadChanged(input);
    case 'crm.lead.convert':
      return leadConverted(input);
    default:
      return null;
  }
}

/** A lead save or board move: a stage event when the stage changed, else "details changed". */
function leadChanged({ row, lookups }: FormatInput): EventBody {
  const { changes } = row;
  const stage = entryOf(changes, 'stageId');
  const from = textOf(stage?.from);
  const to = textOf(stage?.to);
  if (to === null || from === to) {
    const details = detailsOf(changes, LEAD_FIELDS, lookups);
    return body('LEAD_UPDATED', changesTitle('Lead details', details), details, null);
  }
  const details = detailsOf(changes, LEAD_FIELDS, lookups, ['stageId']);
  const kind = lookups.stages.get(to)?.kind;
  if (kind === 'WON') return body('LEAD_WON', 'Marked as won', details, null);
  if (kind === 'LOST') return body('LEAD_LOST', 'Marked as lost', details, null);
  const name = (id: string | null) => (id === null ? 'none' : referenceValue('stage', id, lookups));
  const title = `Stage changed from ${name(from)} to ${name(to)}`;
  return body('LEAD_STAGE_CHANGED', title, details, null);
}

/** "Converted to customer …" (rows before 2026-12-23 stored `convertedCustomerId`). */
function leadConverted({ row, lookups }: FormatInput): EventBody {
  const { changes } = row;
  const customerId =
    textOf(entryOf(changes, 'customerId')?.to) ??
    textOf(entryOf(changes, 'convertedCustomerId')?.to);
  const customer = customerId === null ? undefined : lookups.customers.get(customerId);
  const title =
    customer === undefined
      ? 'Converted to a customer'
      : `Converted to customer ${partyName(customer) ?? ''}`;
  const link = customerId === null ? null : { type: 'CUSTOMER' as const, id: customerId };
  const details = detailsOf(changes, LEAD_FIELDS, lookups, ['customerId']);
  return body('LEAD_CONVERTED', title, details, link);
}

/** "customer CUS-0007 Acme" / "supplier …" / "lead Ravi": the owner on one side of a move. */
function ownerOnSide(
  changes: Record<string, unknown> | null,
  side: 'from' | 'to',
  lookups: TimelineLookups,
): string {
  for (const key of CONTACT_OWNER_KEYS) {
    const id = textOf(entryOf(changes, key)?.[side]);
    if (id === null) continue;
    if (key === 'customerId') return `customer ${referenceValue('customer', id, lookups)}`;
    if (key === 'supplierId') return `supplier ${referenceValue('supplier', id, lookups)}`;
    return `lead ${referenceValue('lead', id, lookups)}`;
  }
  return 'another owner';
}

function contactEvent({ row, leadId, lookups }: FormatInput): EventBody | null {
  const { changes } = row;
  const name =
    textOf(entryOf(changes, 'name')?.to) ?? lookups.contacts.get(row.entityId) ?? 'Unknown';
  const link = { type: 'CONTACT_PERSON' as const, id: row.entityId };
  const person = `Contact person ${name}`;
  switch (row.action) {
    case 'crm.contact.create':
      return body('CONTACT_PERSON_ADDED', `${person} added`, contactDetails(row, lookups), link);
    case 'crm.contact.deactivate':
      return body('CONTACT_PERSON_REMOVED', `${person} removed`, [], link);
    case 'crm.contact.activate':
      return body('CONTACT_PERSON_RESTORED', `${person} made active again`, [], link);
    case 'crm.contact.update':
      break;
    default:
      return null;
  }
  const details = contactDetails(row, lookups);
  const lead = entryOf(changes, 'leadId');
  if (lead !== null && lead.from === leadId) {
    const title = `${person} moved to ${ownerOnSide(changes, 'to', lookups)}`;
    return body('CONTACT_PERSON_MOVED', title, details, link);
  }
  if (lead !== null && lead.to === leadId) {
    const title = `${person} moved here from ${ownerOnSide(changes, 'from', lookups)}`;
    return body('CONTACT_PERSON_MOVED', title, details, link);
  }
  return body('CONTACT_PERSON_UPDATED', `${person} changed`, details, link);
}

/** A person's own fields; the name is in the title of an added person. */
function contactDetails(row: TimelineAuditRow, lookups: TimelineLookups): LeadTimelineDetail[] {
  const skip = row.action === 'crm.contact.create' ? ['name'] : [];
  return detailsOf(row.changes, CONTACT_FIELDS, lookups, skip);
}

function followUpEvent({ row, lookups }: FormatInput): EventBody | null {
  const { changes } = row;
  const typeKey = textOf(entryOf(changes, 'type')?.to) ?? lookups.followUps.get(row.entityId);
  const typeLabels: Labels = FOLLOW_UP_TYPES;
  const type = (typeKey === undefined ? undefined : typeLabels[typeKey]) ?? 'Activity';
  const link = { type: 'ACTIVITY' as const, id: row.entityId };
  const status = textOf(entryOf(changes, 'status')?.to);
  if (row.action === 'crm.followUp.create') return followUpCreated(row, type, status, lookups);
  if (row.action !== 'crm.followUp.update') return null;
  if (status === 'DONE' || status === 'CANCELLED') {
    const details = detailsOf(changes, FOLLOW_UP_FIELDS, lookups, ['status']);
    return status === 'DONE'
      ? body('ACTIVITY_DONE', `${type} marked done`, details, link)
      : body('ACTIVITY_CANCELLED', `${type} cancelled`, details, link);
  }
  const details = detailsOf(changes, FOLLOW_UP_FIELDS, lookups);
  const [only] = details;
  let title = `${type} changed`;
  if (status === 'PLANNED') title = `${type} planned again`;
  else if (details.length === 1 && only?.label === 'Due' && only.to !== null) {
    title = `${type} rescheduled to ${only.to}`;
  } else if (details.length === 1 && only !== undefined) {
    title = `${type}: ${changeSentence(only)}`;
  }
  return body('ACTIVITY_UPDATED', title, details, link);
}

function followUpCreated(
  row: TimelineAuditRow,
  type: string,
  status: string | null,
  lookups: TimelineLookups,
): EventBody {
  const { changes } = row;
  const link = { type: 'ACTIVITY' as const, id: row.entityId };
  const assigneeId = textOf(entryOf(changes, 'assignedTo')?.to);
  const assignee = assigneeId === null ? null : referenceValue('user', assigneeId, lookups);
  const by = assignee === null ? '' : ` (${assignee})`;
  if (status === 'DONE' || status === 'CANCELLED') {
    const details = detailsOf(changes, FOLLOW_UP_FIELDS, lookups, [
      'type',
      'leadId',
      'customerId',
      'assignedTo',
      'status',
    ]);
    return status === 'DONE'
      ? body('ACTIVITY_DONE', `${type} done${by}`, details, link)
      : body('ACTIVITY_CANCELLED', `${type} cancelled${by}`, details, link);
  }
  const dueAt = textOf(entryOf(changes, 'dueAt')?.to);
  const due = dueAt === null ? null : formatIndiaDateTime(dueAt);
  const title = due === null ? `${type} planned${by}` : `${type} planned for ${due}${by}`;
  const details = detailsOf(changes, FOLLOW_UP_FIELDS, lookups, [
    'type',
    'leadId',
    'customerId',
    'dueAt',
    'assignedTo',
    'status',
  ]);
  return body('ACTIVITY_PLANNED', title, details, link);
}

function quotationEvent({ row, lookups }: FormatInput): EventBody | null {
  const { changes, entityId } = row;
  const link = lookups.quotations.has(entityId)
    ? { type: 'QUOTATION' as const, id: entityId }
    : null;
  const number = textOf(entryOf(changes, 'number')?.to) ?? lookups.quotations.get(entityId) ?? null;
  const quotation = number === null ? 'Quotation' : `Quotation ${number}`;
  // This very save posted it (posting not required): the row itself holds the new status.
  const sent = entryOf(changes, 'status')?.to === 'SENT';
  switch (row.action) {
    case 'sales.quotation.create': {
      const total = displayValue('money', entryOf(changes, 'grandTotal')?.to, lookups);
      const created = sent ? `${quotation} created and sent` : 'Quotation created';
      const title = total === null ? created : `${created} (${total})`;
      const details = detailsOf(changes, QUOTATION_FIELDS, lookups, ['leadId', 'grandTotal']);
      return body('QUOTATION_CREATED', title, details, link);
    }
    case 'sales.quotation.update':
      return sent
        ? quotationChanged(row, lookups, link, `${quotation} changed and sent`, 'QUOTATION_SENT')
        : quotationChanged(row, lookups, link, 'Quotation changed', 'QUOTATION_UPDATED');
    case 'sales.quotation.post':
      return body('QUOTATION_SENT', `${quotation} sent`, [], link);
    case 'sales.quotation.cancel':
      return body('QUOTATION_CANCELLED', `${quotation} cancelled`, [], link);
    case 'sales.quotation.delete':
      return body('QUOTATION_DELETED', 'Draft quotation deleted', [], null);
    default:
      return null;
  }
}

/** A save of a draft or sent quotation: the title names the fields, the details their values. */
function quotationChanged(
  row: TimelineAuditRow,
  lookups: TimelineLookups,
  link: LeadTimelineLink | null,
  what: string,
  kind: LeadTimelineEventKind,
): EventBody {
  const details = detailsOf(row.changes, QUOTATION_FIELDS, lookups);
  const labels = details.map((detail) => detail.label).join(', ');
  return body(kind, labels === '' ? what : `${what} (${labels})`, details, link);
}

const FORMATTERS: Readonly<Record<string, (input: FormatInput) => EventBody | null>> = {
  lead: leadEvent,
  contact: contactEvent,
  follow_up: followUpEvent,
  quotation: quotationEvent,
};

/** One audit row → its timeline event; null for a row the timeline does not show. */
export function toTimelineEvent(
  row: TimelineAuditRow,
  leadId: string,
  lookups: TimelineLookups,
): LeadTimelineEvent | null {
  const format = FORMATTERS[row.entityType];
  const event = format?.({ row, leadId, lookups }) ?? null;
  if (event === null) return null;
  const by =
    row.userId !== null && row.userName !== null ? { id: row.userId, name: row.userName } : null;
  return { id: row.id, at: row.at.toISOString(), by, ...event };
}

// ---------- references ----------

/** Which lookup each id-valued field fills. */
const REFERENCE_KEYS: Readonly<Record<string, keyof TimelineReferences>> = {
  assignedTo: 'users',
  customerId: 'customers',
  convertedCustomerId: 'customers',
  supplierId: 'suppliers',
  leadId: 'leads',
  stageId: 'stages',
  paymentTermId: 'paymentTerms',
};

const RECORD_KEYS: Readonly<Record<string, keyof TimelineReferences>> = {
  contact: 'contacts',
  follow_up: 'followUps',
  quotation: 'quotations',
};

/** Every id a page of rows refers to (names to load before formatting). */
export function timelineReferences(rows: readonly TimelineAuditRow[]): TimelineReferences {
  const refs = {
    users: new Set<string>(),
    customers: new Set<string>(),
    suppliers: new Set<string>(),
    leads: new Set<string>(),
    contacts: new Set<string>(),
    followUps: new Set<string>(),
    stages: new Set<string>(),
    paymentTerms: new Set<string>(),
    quotations: new Set<string>(),
  };
  for (const row of rows) {
    const recordKey = RECORD_KEYS[row.entityType];
    if (recordKey !== undefined) refs[recordKey].add(row.entityId);
    for (const [field, kind] of Object.entries(REFERENCE_KEYS)) {
      const entry = entryOf(row.changes, field);
      if (entry === null) continue;
      for (const id of [textOf(entry.from), textOf(entry.to)]) if (id !== null) refs[kind].add(id);
    }
  }
  return refs;
}

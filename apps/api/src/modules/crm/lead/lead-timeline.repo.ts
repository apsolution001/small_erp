/**
 * Lead timeline queries (the audit trail of a lead and its related records). Every function takes
 * a `TenantTx` and ALSO filters by `t.companyId`; the tenant role may SELECT `audit_log` and its
 * RLS policy `audit_log_tenant_read` (migration 0003) limits rows to the session's company, as the
 * second net. The global `user` table has no RLS, so its joins filter by company by hand.
 *
 * Timestamps cross into JavaScript as exact microseconds (decimal text): a JS `Date` keeps only
 * milliseconds, and a cursor or a window bound rounded to milliseconds would skip or repeat rows
 * written within the same millisecond.
 *
 * Index use: the page query is a set of `(entity_type, entity_id)` lookups, which
 * `audit_log_entity_idx (entity_type, entity_id)` serves. The link-change scan (`findLeadLinkChanges`)
 * filters on `changes->'leadId'` (and `changes->'deleted'->'leadId'`), which no index covers: it
 * reads the company's create / update rows of contacts, follow-ups and quotations and its
 * quotation delete rows (see the lead-timeline report for the index proposal).
 */
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  auditLog,
  contacts,
  customers,
  followUps,
  leads,
  leadStages,
  paymentTerms,
  quotations,
  suppliers,
  user,
} from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  LEAD_ACTIONS,
  LEAD_ENTITY,
  type CurrentMember,
  type LeadLinkChange,
  type LeadMembership,
  type TimelineChildSource,
  type TimelineChildType,
} from './lead-timeline.sources.js';

/** One audit row of the timeline, with the acting user's name. */
export interface TimelineAuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  changes: Record<string, unknown> | null;
  userId: string | null;
  userName: string | null;
  at: Date;
  /** `at` in microseconds since 1970 UTC (decimal text, exact). */
  atMicros: string;
}

/** Where the previous page ended (exclusive). */
export interface TimelineCursor {
  atMicros: string;
  id: string;
}

export interface TimelinePageQuery {
  leadId: string;
  sources: readonly TimelineChildSource[];
  membership: LeadMembership;
  cursor: TimelineCursor | null;
  /** Rows to read (the caller asks one more than it shows, to know if there is a next page). */
  limit: number;
}

const inCompany = (t: TenantTx) => eq(auditLog.companyId, t.companyId);

/** A timestamptz as exact microseconds since 1970 UTC (decimal text). */
const microsOf = (column: SQL | typeof auditLog.createdAt): SQL<string> =>
  sql<string>`(extract(epoch from ${column}) * 1000000)::bigint::text`;

/** Microseconds since 1970 UTC (decimal text) back to a timestamptz, exactly. */
const fromMicros = (micros: string): SQL =>
  sql`(timestamptz 'epoch' + ${micros}::bigint * interval '1 microsecond')`;

/** The lead before the change; for a delete row, the lead the deleted record was on. */
const leadIdFrom = sql<string | null>`coalesce(
  nullif(${auditLog.changes} -> 'leadId' ->> 'from', ''),
  nullif(${auditLog.changes} -> 'deleted' ->> 'leadId', '')
)`;
const leadIdTo = sql<string | null>`nullif(${auditLog.changes} -> 'leadId' ->> 'to', '')`;

/**
 * Every create / update row that set `leadId` to this lead or changed it away from it, and every
 * delete row of a record that was on this lead, for the related records the user may see (the rows
 * `membershipOf` turns into windows).
 */
export async function findLeadLinkChanges(
  t: TenantTx,
  leadId: string,
  sources: readonly TimelineChildSource[],
): Promise<LeadLinkChange[]> {
  if (sources.length === 0) return [];
  const rows = await t.tx
    .select({
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      action: auditLog.action,
      atMicros: microsOf(auditLog.createdAt),
      from: leadIdFrom,
      to: leadIdTo,
    })
    .from(auditLog)
    .where(
      and(
        inCompany(t),
        eq(auditLog.outcome, 'success'),
        inArray(
          auditLog.entityType,
          sources.map((source) => source.type),
        ),
        inArray(
          auditLog.action,
          sources.flatMap((source) => source.linkActions),
        ),
        or(sql`${leadIdFrom} = ${leadId}`, sql`${leadIdTo} = ${leadId}`),
      ),
    );
  return rows.flatMap((row) =>
    row.entityId === null
      ? []
      : [
          {
            entityType: row.entityType as TimelineChildType,
            entityId: row.entityId,
            atMicros: row.atMicros,
            isCreate: row.action.endsWith('.create'),
            from: row.from,
            to: row.to,
          },
        ],
  );
}

/** The ids of one related table linked to the lead now (`lead_id`). */
function currentIdsOf(t: TenantTx, type: TimelineChildType, leadId: string) {
  switch (type) {
    case 'contact':
      return t.tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.companyId, t.companyId), eq(contacts.leadId, leadId)));
    case 'follow_up':
      return t.tx
        .select({ id: followUps.id })
        .from(followUps)
        .where(and(eq(followUps.companyId, t.companyId), eq(followUps.leadId, leadId)));
    case 'quotation':
      return t.tx
        .select({ id: quotations.id })
        .from(quotations)
        .where(and(eq(quotations.companyId, t.companyId), eq(quotations.leadId, leadId)));
  }
}

/** The related records linked to the lead now, for the sources the user may see. */
export async function findCurrentMembers(
  t: TenantTx,
  leadId: string,
  sources: readonly TimelineChildSource[],
): Promise<CurrentMember[]> {
  const members: CurrentMember[] = [];
  for (const source of sources) {
    const rows = await currentIdsOf(t, source.type, leadId);
    for (const row of rows) members.push({ entityType: source.type, entityId: row.id });
  }
  return members;
}

/** `(entity_type, entity_id)` conditions: the lead itself and every related record's rows. */
function entityConditions(query: TimelinePageQuery): SQL[] {
  const conditions: SQL[] = [
    sql`(${auditLog.entityType} = ${LEAD_ENTITY} and ${auditLog.entityId} = ${query.leadId})`,
  ];
  for (const [type, ids] of query.membership.whole) {
    if (ids.length === 0) continue;
    conditions.push(
      sql`(${auditLog.entityType} = ${type} and ${inArray(auditLog.entityId, [...ids])})`,
    );
  }
  for (const window of query.membership.windows) {
    const parts: SQL[] = [
      sql`${auditLog.entityType} = ${window.entityType}`,
      sql`${auditLog.entityId} = ${window.entityId}`,
    ];
    if (window.fromMicros !== null) {
      parts.push(sql`${auditLog.createdAt} >= ${fromMicros(window.fromMicros)}`);
    }
    if (window.untilMicros !== null) {
      parts.push(sql`${auditLog.createdAt} <= ${fromMicros(window.untilMicros)}`);
    }
    conditions.push(sql`(${sql.join(parts, sql` and `)})`);
  }
  return conditions;
}

/** One page of the timeline's audit rows, newest first (`created_at desc, id desc`). */
export async function findTimelineRows(
  t: TenantTx,
  query: TimelinePageQuery,
): Promise<TimelineAuditRow[]> {
  const actions = [...LEAD_ACTIONS, ...query.sources.flatMap((source) => source.actions)];
  const cursor =
    query.cursor === null
      ? undefined
      : sql`(${auditLog.createdAt}, ${auditLog.id}) < (${fromMicros(query.cursor.atMicros)}, ${query.cursor.id}::uuid)`;
  const rows = await t.tx
    .select({
      id: auditLog.id,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      changes: auditLog.changes,
      userId: auditLog.userId,
      userName: user.name,
      at: auditLog.createdAt,
      atMicros: microsOf(auditLog.createdAt),
    })
    .from(auditLog)
    .leftJoin(user, and(eq(user.id, auditLog.userId), eq(user.companyId, t.companyId)))
    .where(
      and(
        inCompany(t),
        eq(auditLog.outcome, 'success'),
        inArray(auditLog.action, actions),
        or(...entityConditions(query)),
        cursor,
      ),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(query.limit);
  return rows.flatMap((row) =>
    row.entityType === null || row.entityId === null
      ? []
      : [{ ...row, entityType: row.entityType, entityId: row.entityId }],
  );
}

/** Names the timeline shows instead of ids. */
export interface TimelineLookups {
  users: ReadonlyMap<string, string>;
  customers: ReadonlyMap<string, { code: string; name: string }>;
  suppliers: ReadonlyMap<string, { code: string; name: string }>;
  leads: ReadonlyMap<string, string>;
  /** Current name of a contact person. */
  contacts: ReadonlyMap<string, string>;
  /** Current type of an activity. */
  followUps: ReadonlyMap<string, string>;
  /** Name and kind of a lead stage (inactive ones too: a lead may have passed through them). */
  stages: ReadonlyMap<string, { name: string; kind: string }>;
  paymentTerms: ReadonlyMap<string, string>;
  /** Current number of a quotation (null: still a draft); a deleted quotation is absent. */
  quotations: ReadonlyMap<string, string | null>;
}

/** The ids a page refers to, per kind of record. */
export interface TimelineReferences {
  users: ReadonlySet<string>;
  customers: ReadonlySet<string>;
  suppliers: ReadonlySet<string>;
  leads: ReadonlySet<string>;
  contacts: ReadonlySet<string>;
  followUps: ReadonlySet<string>;
  stages: ReadonlySet<string>;
  paymentTerms: ReadonlySet<string>;
  quotations: ReadonlySet<string>;
}

async function namesOf<K>(
  ids: ReadonlySet<string>,
  load: (ids: string[]) => Promise<{ id: string; value: K }[]>,
): Promise<Map<string, K>> {
  if (ids.size === 0) return new Map();
  const rows = await load([...ids]);
  return new Map(rows.map((row) => [row.id, row.value]));
}

/** Loads every name a page needs (one query per kind, only the kinds it refers to). */
export async function loadTimelineLookups(
  t: TenantTx,
  refs: TimelineReferences,
): Promise<TimelineLookups> {
  const c = t.companyId;
  const users = await namesOf(refs.users, (ids) =>
    t.tx
      .select({ id: user.id, value: user.name })
      .from(user)
      .where(and(eq(user.companyId, c), inArray(user.id, ids))),
  );
  const customerNames = await namesOf(refs.customers, (ids) =>
    t.tx
      .select({ id: customers.id, value: { code: customers.code, name: customers.name } })
      .from(customers)
      .where(and(eq(customers.companyId, c), inArray(customers.id, ids))),
  );
  const supplierNames = await namesOf(refs.suppliers, (ids) =>
    t.tx
      .select({ id: suppliers.id, value: { code: suppliers.code, name: suppliers.name } })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, c), inArray(suppliers.id, ids))),
  );
  const leadNames = await namesOf(refs.leads, (ids) =>
    t.tx
      .select({ id: leads.id, value: leads.personName })
      .from(leads)
      .where(and(eq(leads.companyId, c), inArray(leads.id, ids))),
  );
  const records = await loadRecordNames(t, refs);
  const sales = await loadQuotationNames(t, refs);
  return {
    users,
    customers: customerNames,
    suppliers: supplierNames,
    leads: leadNames,
    ...records,
    ...sales,
  };
}

/** Current names of the related records (contact, activity type) and of the lead stages. */
async function loadRecordNames(
  t: TenantTx,
  refs: TimelineReferences,
): Promise<Pick<TimelineLookups, 'contacts' | 'followUps' | 'stages'>> {
  const c = t.companyId;
  const contactNames = await namesOf(refs.contacts, (ids) =>
    t.tx
      .select({ id: contacts.id, value: contacts.name })
      .from(contacts)
      .where(and(eq(contacts.companyId, c), inArray(contacts.id, ids))),
  );
  const followUpTypes = await namesOf(refs.followUps, (ids) =>
    t.tx
      .select({ id: followUps.id, value: followUps.type })
      .from(followUps)
      .where(and(eq(followUps.companyId, c), inArray(followUps.id, ids))),
  );
  const stages = await namesOf(refs.stages, (ids) =>
    t.tx
      .select({ id: leadStages.id, value: { name: leadStages.name, kind: leadStages.kind } })
      .from(leadStages)
      .where(and(eq(leadStages.companyId, c), inArray(leadStages.id, ids))),
  );
  return { contacts: contactNames, followUps: followUpTypes, stages };
}

/** Payment term names and the numbers of the quotations that still exist. */
async function loadQuotationNames(
  t: TenantTx,
  refs: TimelineReferences,
): Promise<Pick<TimelineLookups, 'paymentTerms' | 'quotations'>> {
  const c = t.companyId;
  const terms = await namesOf(refs.paymentTerms, (ids) =>
    t.tx
      .select({ id: paymentTerms.id, value: paymentTerms.name })
      .from(paymentTerms)
      .where(and(eq(paymentTerms.companyId, c), inArray(paymentTerms.id, ids))),
  );
  const numbers = await namesOf(refs.quotations, (ids) =>
    t.tx
      .select({ id: quotations.id, value: quotations.number })
      .from(quotations)
      .where(and(eq(quotations.companyId, c), inArray(quotations.id, ids))),
  );
  return { paymentTerms: terms, quotations: numbers };
}

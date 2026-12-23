/**
 * Lead queries. Every function takes a `TenantTx` (a transaction bound to the session's company)
 * and ALSO filters by `t.companyId`; RLS is the second net.
 *
 * The stage (INNER: every lead has a stage of its own company), the assignee (`user`, a global auth
 * table without RLS) and the customer are joined with plain joins limited to the same company (no
 * correlated subqueries), so a row can never show another company's stage, user or customer.
 */
import type { LeadSource, LeadStageKind, OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { customers, leads, leadStages, user } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  searchCondition,
  type ListPage,
} from '../../../core/list/list-page.js';
import { optionsPage } from '../../../core/list/options.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The columns a lead save writes (`customerId` is also written by "Convert to customer"). */
export interface LeadValues {
  title: string | null;
  personName: string;
  companyName: string | null;
  mobile: string | null;
  email: string | null;
  source: LeadSource;
  stageId: string;
  customerId: string | null;
  /** numeric(15,2) as Postgres prints it (`'1250.00'`). */
  expectedValue: string;
  expectedCloseDate: string | null;
  assignedTo: string | null;
  notes: string | null;
  closedAt: Date | null;
}

export interface LeadRow extends LeadValues {
  id: string;
  stageName: string;
  stageKind: LeadStageKind;
  /** Name of the assigned user (null when none). */
  assignedToName: string | null;
  customerCode: string | null;
  customerName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type LeadSort =
  'personName' | 'companyName' | 'stage' | 'expectedValue' | 'expectedCloseDate' | 'createdAt';

/** Parsed `leadListQuerySchema` (paging, search, sort and the lead filters). */
export interface LeadListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: LeadSort | undefined;
  dir: 'asc' | 'desc';
  stageId?: string | undefined;
  stageKind?: LeadStageKind | undefined;
  source?: LeadSource | undefined;
  assignedToId?: string | undefined;
  customerId?: string | undefined;
}

export type LeadExportQuery = Omit<LeadListQuery, 'page' | 'pageSize'>;

const columns = {
  id: leads.id,
  title: leads.title,
  personName: leads.personName,
  companyName: leads.companyName,
  mobile: leads.mobile,
  email: leads.email,
  // The `leads_source_ck` / `lead_stages_kind_ck` checks keep these inside the fixed lists.
  source: sql<LeadSource>`${leads.source}`,
  stageId: leads.stageId,
  stageName: leadStages.name,
  stageKind: sql<LeadStageKind>`${leadStages.kind}`,
  customerId: leads.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  expectedValue: leads.expectedValue,
  expectedCloseDate: leads.expectedCloseDate,
  assignedTo: leads.assignedTo,
  assignedToName: user.name,
  notes: leads.notes,
  closedAt: leads.closedAt,
  createdAt: leads.createdAt,
  updatedAt: leads.updatedAt,
};

const spec = listSpec<LeadSort>({
  search: [leads.title, leads.personName, leads.companyName, leads.mobile, leads.email],
  sort: {
    personName: sql`lower(${leads.personName})`,
    companyName: sql`lower(${leads.companyName})`,
    stage: leadStages.sortOrder,
    expectedValue: leads.expectedValue,
    expectedCloseDate: leads.expectedCloseDate,
    createdAt: leads.createdAt,
  },
  defaultSort: 'createdAt',
  id: leads.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(leads.companyId, t.companyId);
const sameCompanyStage = (t: TenantTx) =>
  and(eq(leadStages.id, leads.stageId), eq(leadStages.companyId, t.companyId));

/** `leads JOIN lead_stages LEFT JOIN user LEFT JOIN customers`, all of the same company. */
function selectLeads(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(leads)
    .innerJoin(leadStages, sameCompanyStage(t))
    .leftJoin(user, and(eq(user.id, leads.assignedTo), eq(user.companyId, t.companyId)))
    .leftJoin(
      customers,
      and(eq(customers.id, leads.customerId), eq(customers.companyId, t.companyId)),
    );
}

const optional = <V>(value: V | undefined, condition: (value: V) => SQL): SQL | undefined =>
  value === undefined ? undefined : condition(value);

function filterWhere(t: TenantTx, query: LeadExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    optional(query.stageId, (id) => eq(leads.stageId, id)),
    optional(query.stageKind, (kind) => eq(leadStages.kind, kind)),
    optional(query.source, (source) => eq(leads.source, source)),
    optional(query.assignedToId, (id) => eq(leads.assignedTo, id)),
    optional(query.customerId, (id) => eq(leads.customerId, id)),
  );
}

/** Leads joined to their stage (the count needs the join for the stage-kind filter). */
async function countLeads(t: TenantTx, where: SQL | undefined): Promise<number> {
  const [row] = await t.tx
    .select({ total: sql<number>`count(*)::int` })
    .from(leads)
    .innerJoin(leadStages, sameCompanyStage(t))
    .where(where);
  return row?.total ?? 0;
}

export function listLeads(t: TenantTx, query: LeadListQuery): Promise<ListPage<LeadRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectLeads(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => countLeads(t, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allLeads(t: TenantTx, query: LeadExportQuery): Promise<LeadRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectLeads(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** A lead still being worked on: its stage is OPEN (Won and Lost leads are closed). */
const leadIsOpen = sql<boolean>`${leadStages.kind} = 'OPEN'`;

/** What a lead picker shows (quotations, follow-ups): "title — person name", else the person. */
const optionLabel = sql<string>`case when btrim(coalesce(${leads.title}, '')) = '' then ${leads.personName} else ${leads.title} || ' — ' || ${leads.personName} end`;

const optionColumns = {
  id: leads.id,
  code: leads.companyName,
  name: optionLabel,
  // A closed (Won / Lost) lead is offered only through `include` (shown as inactive).
  isActive: leadIsOpen,
};

function selectOptions(t: TenantTx) {
  return t.tx.select(optionColumns).from(leads).innerJoin(leadStages, sameCompanyStage(t));
}

/** Lead dropdown: open leads (OPEN stage); `include` adds a saved one whatever its stage. */
export function leadOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      selectOptions(t)
        .where(and(inCompany(t), leadIsOpen, searchCondition(spec.search, query.q)))
        .orderBy(sql`lower(${leads.personName})`, asc(leads.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await selectOptions(t).where(and(inCompany(t), eq(leads.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One lead of the company, or null. `forUpdate` locks the lead row only (`FOR UPDATE OF leads`),
 * never the joined stage, user or customer.
 */
export async function findLead(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<LeadRow | null> {
  const query = selectLeads(t).where(and(inCompany(t), eq(leads.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update', { of: leads }) : await query;
  return row ?? null;
}

/**
 * Locks one lead for a stage move made while saving ANOTHER record, and returns its stage; null
 * when it is not in the company. Two deliberate differences from `findLead({ forUpdate })`:
 * - `NO KEY UPDATE`: the other record's foreign key already holds a KEY SHARE lock on the lead, so
 *   two such saves asking for `FOR UPDATE` would deadlock;
 * - no join: after waiting for a concurrent stage change, Postgres would re-check the old joined
 *   stage and drop the row.
 */
export async function lockLeadStage(t: TenantTx, id: string): Promise<{ stageId: string } | null> {
  const [row] = await t.tx
    .select({ stageId: leads.stageId })
    .from(leads)
    .where(and(inCompany(t), eq(leads.id, id)))
    .for('no key update');
  return row ?? null;
}

/**
 * For records that reference a lead (follow-ups, contact persons, the timeline): its person name,
 * title and customer, or null when not found in the company.
 */
export async function findLeadReference(
  t: TenantTx,
  id: string,
): Promise<{ personName: string; title: string | null; customerId: string | null } | null> {
  const [row] = await t.tx
    .select({ personName: leads.personName, title: leads.title, customerId: leads.customerId })
    .from(leads)
    .where(and(inCompany(t), eq(leads.id, id)));
  return row ?? null;
}

/** Inserts and returns the new id (callers re-read with `findLead` for the joined names). */
export async function insertLead(t: TenantTx, values: LeadValues, userId: string): Promise<string> {
  const [row] = await t.tx
    .insert(leads)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: leads.id });
  if (!row) throw new Error('Lead insert returned no row');
  return row.id;
}

export async function updateLead(
  t: TenantTx,
  id: string,
  values: Partial<LeadValues>,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(leads)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(leads.id, id)))
    .returning({ id: leads.id });
  if (updated.length === 0) throw new Error(`Lead ${id} vanished inside its own transaction`);
}

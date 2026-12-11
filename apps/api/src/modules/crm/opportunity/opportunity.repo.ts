/**
 * Opportunity queries. Every function takes a `TenantTx`, so it only runs inside a transaction
 * bound to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second
 * net).
 *
 * Lead and customer are joined with plain LEFT JOINs (exactly one of them is set) and the owner
 * with an INNER JOIN, each limited to the same company (no correlated subquery), so a row can never
 * show another company's lead, customer or user. `user` is a global auth table without RLS, so its
 * company condition is the only guard there. The count runs over the same joins because the
 * search also matches the customer's and the lead's names.
 *
 * Leads and users are read with this module's own small read-only queries (the Leads and Users
 * modules are not imported).
 */
import { opportunityStageSchema, type OpportunityStage, type OptionsResponse } from '@erp/shared';
import { and, asc, count, eq, sql, type SQL } from 'drizzle-orm';
import { customers, leads, opportunities, user } from '../../../db/schema/index.js';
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
import type { ReferenceRow } from '../../../core/masters/active-reference.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The stored columns a save writes. */
export interface OpportunityValues {
  title: string;
  leadId: string | null;
  customerId: string | null;
  stage: OpportunityStage;
  /** numeric(15,2) as Postgres prints it (`1500.00`). */
  expectedValue: string;
  /** `YYYY-MM-DD`. */
  expectedCloseDate: string | null;
  ownerId: string;
  notes: string | null;
  closedAt: Date | null;
}

export interface OpportunityRow extends OpportunityValues {
  id: string;
  leadPersonName: string | null;
  customerCode: string | null;
  customerName: string | null;
  ownerName: string;
  createdAt: Date;
  updatedAt: Date;
}

export type OpportunitySort = 'title' | 'stage' | 'expectedValue' | 'expectedCloseDate';

/** List filters of the contract (`opportunityListQuerySchema`). */
export interface OpportunityListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: OpportunitySort | undefined;
  dir: 'asc' | 'desc';
  stage?: OpportunityStage | undefined;
  ownerId?: string | undefined;
}
export type OpportunityExportQuery = Omit<OpportunityListQuery, 'page' | 'pageSize'>;

const columns = {
  id: opportunities.id,
  title: opportunities.title,
  leadId: opportunities.leadId,
  leadPersonName: leads.personName,
  customerId: opportunities.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  // The column is constrained to the contract's stages (`opportunities_stage_ck`).
  stage: sql<OpportunityStage>`${opportunities.stage}`,
  expectedValue: opportunities.expectedValue,
  expectedCloseDate: opportunities.expectedCloseDate,
  ownerId: opportunities.ownerId,
  ownerName: user.name,
  notes: opportunities.notes,
  closedAt: opportunities.closedAt,
  createdAt: opportunities.createdAt,
  updatedAt: opportunities.updatedAt,
};

/** Stage sorts in pipeline order (New → Proposal → Negotiation → Won → Lost), not by spelling. */
const stageOrder = sql`array_position(array[${sql.join(
  opportunityStageSchema.options.map((stage) => sql`${stage}`),
  sql`, `,
)}]::text[], ${opportunities.stage})`;

const spec = listSpec<OpportunitySort>({
  search: [opportunities.title, customers.name, leads.personName],
  sort: {
    title: sql`lower(${opportunities.title})`,
    stage: stageOrder,
    expectedValue: opportunities.expectedValue,
    expectedCloseDate: opportunities.expectedCloseDate,
  },
  defaultSort: 'title',
  id: opportunities.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(opportunities.companyId, t.companyId);

const sameCompanyLead = (t: TenantTx) =>
  and(eq(leads.id, opportunities.leadId), eq(leads.companyId, t.companyId));
const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, opportunities.customerId), eq(customers.companyId, t.companyId));
const sameCompanyOwner = (t: TenantTx) =>
  and(eq(user.id, opportunities.ownerId), eq(user.companyId, t.companyId));

/** `opportunities LEFT JOIN leads LEFT JOIN customers JOIN user`, all of the same company. */
function selectOpportunities(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(opportunities)
    .leftJoin(leads, sameCompanyLead(t))
    .leftJoin(customers, sameCompanyCustomer(t))
    .innerJoin(user, sameCompanyOwner(t));
}

function listFilter(
  t: TenantTx,
  query: Pick<OpportunityListQuery, 'q' | 'stage' | 'ownerId'>,
): SQL | undefined {
  return listWhere(
    spec,
    // Opportunities have no active / inactive status: `all` adds no status condition.
    { q: query.q, status: 'all' },
    inCompany(t),
    query.stage === undefined ? undefined : eq(opportunities.stage, query.stage),
    query.ownerId === undefined ? undefined : eq(opportunities.ownerId, query.ownerId),
  );
}

async function countOpportunities(t: TenantTx, where: SQL | undefined): Promise<number> {
  const [row] = await t.tx
    .select({ total: count() })
    .from(opportunities)
    .leftJoin(leads, sameCompanyLead(t))
    .leftJoin(customers, sameCompanyCustomer(t))
    .innerJoin(user, sameCompanyOwner(t))
    .where(where);
  return row?.total ?? 0;
}

export function listOpportunities(
  t: TenantTx,
  query: OpportunityListQuery,
): Promise<ListPage<OpportunityRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectOpportunities(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => countOpportunities(t, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allOpportunities(
  t: TenantTx,
  query: OpportunityExportQuery,
): Promise<OpportunityRow[]> {
  const where = listFilter(t, query);
  return allRows((limit, offset) =>
    selectOpportunities(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/**
 * One opportunity of the company, or null. `forUpdate` locks the opportunity row only
 * (`FOR UPDATE OF opportunities`, so the joined lead, customer and user are never locked).
 */
export async function findOpportunity(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<OpportunityRow | null> {
  const query = selectOpportunities(t).where(and(inCompany(t), eq(opportunities.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: opportunities }) : await query;
  return row ?? null;
}

/** A lead of the company as an opportunity sees it, or null. */
export interface LeadReference {
  personName: string;
  status: string;
  /** Code of the customer it was converted to (null when not converted). */
  convertedCustomerCode: string | null;
}

/**
 * Read-only: one lead of the company with its conversion state. The lead row is share-locked
 * (`FOR SHARE OF leads`) until the save commits, so the lead cannot be converted between this
 * check and the opportunity insert.
 */
export async function findLeadReference(t: TenantTx, id: string): Promise<LeadReference | null> {
  const [row] = await t.tx
    .select({
      personName: leads.personName,
      status: leads.status,
      convertedCustomerCode: customers.code,
    })
    .from(leads)
    .leftJoin(
      customers,
      and(eq(customers.id, leads.convertedCustomerId), eq(customers.companyId, t.companyId)),
    )
    .where(and(eq(leads.companyId, t.companyId), eq(leads.id, id)))
    .for('share', { of: leads });
  return row ?? null;
}

/** Read-only: a user of the company (status + name), for the owner reference. */
export async function findUserReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: user.isActive, display: user.name })
    .from(user)
    .where(and(eq(user.companyId, t.companyId), eq(user.id, id)));
  return row ?? null;
}

/** Inserts and returns the new id (callers re-read with `findOpportunity` for the joins). */
export async function insertOpportunity(
  t: TenantTx,
  values: OpportunityValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(opportunities)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: opportunities.id });
  if (!row) throw new Error('Opportunity insert returned no row');
  return row.id;
}

export async function updateOpportunity(
  t: TenantTx,
  id: string,
  values: Partial<OpportunityValues>,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(opportunities)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(opportunities.id, id)))
    .returning({ id: opportunities.id });
  if (updated.length === 0) {
    throw new Error(`Opportunity ${id} vanished inside its own transaction`);
  }
}

const optionColumns = {
  id: opportunities.id,
  code: sql<string | null>`null`,
  name: opportunities.title,
  // Opportunities have no Active / Inactive status: every stage may be picked (e.g. a quotation).
  isActive: sql<boolean>`true`,
};

/** Opportunity dropdown (searched on the title); `include` adds a saved one. */
export function opportunityOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(opportunities)
        .where(and(inCompany(t), searchCondition([opportunities.title], query.q)))
        .orderBy(sql`lower(${opportunities.title})`, asc(opportunities.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(opportunities)
        .where(and(inCompany(t), eq(opportunities.id, id)));
      return row ?? null;
    },
  });
}

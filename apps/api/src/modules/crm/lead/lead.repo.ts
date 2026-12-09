/**
 * Lead queries. Every function takes a `TenantTx` (a transaction bound to the session's company)
 * and ALSO filters by `t.companyId`; RLS is the second net.
 *
 * The assignee (`user`, a global auth table without RLS) and the converted customer are joined
 * with plain LEFT JOINs limited to the same company (no correlated subqueries), so a row can never
 * show another company's user or customer.
 */
import type { LeadSource, LeadStatus, OptionsResponse } from '@erp/shared';
import { and, asc, eq, ne, sql, type SQL } from 'drizzle-orm';
import { customers, leads, user } from '../../../db/schema/index.js';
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

/** The columns a lead save writes (status CONVERTED is written only by the conversion). */
export interface LeadValues {
  personName: string;
  companyName: string | null;
  mobile: string | null;
  email: string | null;
  source: LeadSource;
  status: LeadStatus;
  assignedTo: string | null;
  notes: string | null;
}

export interface LeadRow extends LeadValues {
  id: string;
  /** Name of the assigned user (null when none). */
  assignedToName: string | null;
  convertedCustomerId: string | null;
  convertedCustomerCode: string | null;
  convertedCustomerName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type LeadSort = 'personName' | 'companyName' | 'status' | 'createdAt';

/** Parsed `leadListQuerySchema` (paging, search, sort and the lead filters). */
export interface LeadListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: LeadSort | undefined;
  dir: 'asc' | 'desc';
  status?: LeadStatus | undefined;
  source?: LeadSource | undefined;
  assignedToId?: string | undefined;
}

export type LeadExportQuery = Omit<LeadListQuery, 'page' | 'pageSize'>;

const columns = {
  id: leads.id,
  personName: leads.personName,
  companyName: leads.companyName,
  mobile: leads.mobile,
  email: leads.email,
  // The `leads_source_ck` / `leads_status_ck` checks keep these inside the fixed lists.
  source: sql<LeadSource>`${leads.source}`,
  status: sql<LeadStatus>`${leads.status}`,
  assignedTo: leads.assignedTo,
  assignedToName: user.name,
  notes: leads.notes,
  convertedCustomerId: leads.convertedCustomerId,
  convertedCustomerCode: customers.code,
  convertedCustomerName: customers.name,
  createdAt: leads.createdAt,
  updatedAt: leads.updatedAt,
};

const spec = listSpec<LeadSort>({
  search: [leads.personName, leads.companyName, leads.mobile, leads.email],
  sort: {
    personName: sql`lower(${leads.personName})`,
    companyName: sql`lower(${leads.companyName})`,
    status: leads.status,
    createdAt: leads.createdAt,
  },
  defaultSort: 'createdAt',
  id: leads.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(leads.companyId, t.companyId);

/** `leads LEFT JOIN user LEFT JOIN customers`, both of the same company. */
function selectLeads(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(leads)
    .leftJoin(user, and(eq(user.id, leads.assignedTo), eq(user.companyId, t.companyId)))
    .leftJoin(
      customers,
      and(eq(customers.id, leads.convertedCustomerId), eq(customers.companyId, t.companyId)),
    );
}

function filterWhere(t: TenantTx, query: LeadExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(leads.status, query.status),
    query.source === undefined ? undefined : eq(leads.source, query.source),
    query.assignedToId === undefined ? undefined : eq(leads.assignedTo, query.assignedToId),
  );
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
    count: () => t.tx.$count(leads, where),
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

const optionColumns = {
  id: leads.id,
  code: leads.companyName,
  name: leads.personName,
  // A converted lead is "done": offered only through `include` (shown as inactive).
  isActive: sql<boolean>`${leads.status} <> 'CONVERTED'`,
};

/** Lead dropdown: leads not yet converted; `include` adds a saved one whatever its status. */
export function leadOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(leads)
        .where(
          and(inCompany(t), ne(leads.status, 'CONVERTED'), searchCondition(spec.search, query.q)),
        )
        .orderBy(sql`lower(${leads.personName})`, asc(leads.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(leads)
        .where(and(inCompany(t), eq(leads.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One lead of the company, or null. `forUpdate` locks the lead row only (`FOR UPDATE OF leads`),
 * never the joined user or customer.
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

/** For records that reference a lead (follow-ups): its person name, or null when not found. */
export async function findLeadReference(
  t: TenantTx,
  id: string,
): Promise<{ personName: string; status: LeadStatus } | null> {
  const [row] = await t.tx
    .select({ personName: leads.personName, status: sql<LeadStatus>`${leads.status}` })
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
  values: Partial<LeadValues> & { convertedCustomerId?: string },
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(leads)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(leads.id, id)))
    .returning({ id: leads.id });
  if (updated.length === 0) throw new Error(`Lead ${id} vanished inside its own transaction`);
}

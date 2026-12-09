/**
 * Contact queries. Every function takes a `TenantTx`, so it only runs inside a transaction bound
 * to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second net).
 *
 * The customer is joined with a plain INNER JOIN limited to the same company (no correlated
 * subquery), so a row can never show another company's customer. A contact always has a customer
 * of its own company (the service checks it), so the inner join never hides a row. The count runs
 * over the same join because the search also matches the customer's name.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, count, eq, ne, sql, type SQL } from 'drizzle-orm';
import { contacts, customers } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import { optionsPage } from '../../../core/list/options.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The partial unique index behind "at most one primary contact per customer". */
export const CONTACT_PRIMARY_UNIQUE = 'contacts_one_primary_uq';

/** The stored columns a save writes. */
export interface ContactValues {
  customerId: string;
  name: string;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface ContactRow extends ContactValues {
  id: string;
  customerCode: string;
  customerName: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ContactSort = 'name' | 'customer';

/** List filters of the contract (`contactListQuerySchema`). */
export type ContactListQuery = ListQuery<ContactSort> & { customerId?: string | undefined };
export type ContactExportQuery = Omit<ContactListQuery, 'page' | 'pageSize'>;

const columns = {
  id: contacts.id,
  customerId: contacts.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  name: contacts.name,
  designation: contacts.designation,
  mobile: contacts.mobile,
  email: contacts.email,
  isPrimary: contacts.isPrimary,
  isActive: contacts.isActive,
  createdAt: contacts.createdAt,
  updatedAt: contacts.updatedAt,
};

const spec = listSpec<ContactSort>({
  search: [contacts.name, contacts.mobile, contacts.email, customers.name],
  sort: {
    name: sql`lower(${contacts.name})`,
    customer: sql`lower(${customers.name})`,
  },
  defaultSort: 'name',
  id: contacts.id,
  isActive: contacts.isActive,
});

const inCompany = (t: TenantTx) => eq(contacts.companyId, t.companyId);

const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, contacts.customerId), eq(customers.companyId, t.companyId));

/** `contacts JOIN customers` of the same company. */
function selectContacts(t: TenantTx) {
  return t.tx.select(columns).from(contacts).innerJoin(customers, sameCompanyCustomer(t));
}

function listFilter(t: TenantTx, query: Omit<ContactExportQuery, 'sort' | 'dir'>): SQL | undefined {
  const byCustomer =
    query.customerId === undefined ? undefined : eq(contacts.customerId, query.customerId);
  return listWhere(spec, query, inCompany(t), byCustomer);
}

async function countContacts(t: TenantTx, where: SQL | undefined): Promise<number> {
  const [row] = await t.tx
    .select({ total: count() })
    .from(contacts)
    .innerJoin(customers, sameCompanyCustomer(t))
    .where(where);
  return row?.total ?? 0;
}

export function listContacts(t: TenantTx, query: ContactListQuery): Promise<ListPage<ContactRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectContacts(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => countContacts(t, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allContacts(t: TenantTx, query: ContactExportQuery): Promise<ContactRow[]> {
  const where = listFilter(t, query);
  return allRows((limit, offset) =>
    selectContacts(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = {
  id: contacts.id,
  code: sql<string | null>`null`,
  name: contacts.name,
  isActive: contacts.isActive,
};

/** Active contacts searched like the list (name, mobile, email, customer name). */
export function contactOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(contacts)
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(listWhere(spec, { q: query.q, status: 'active' }, inCompany(t)))
        .orderBy(asc(sql`lower(${contacts.name})`), asc(contacts.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(contacts)
        .where(and(inCompany(t), eq(contacts.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One contact of the company, or null. `forUpdate` locks the contact row only
 * (`FOR UPDATE OF contacts`, so the joined customer is never locked).
 */
export async function findContact(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ContactRow | null> {
  const query = selectContacts(t).where(and(inCompany(t), eq(contacts.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: contacts }) : await query;
  return row ?? null;
}

/**
 * Serialises "make a contact primary" per customer: locks the customer row with
 * `FOR NO KEY UPDATE` (conflicts only with itself and with writes to that customer, never with
 * the foreign-key checks of other inserts). Two users saving a primary contact for the same
 * customer at the same moment then run one after the other, so the second clears the first's
 * primary instead of failing on the unique index.
 */
export async function lockCustomerForPrimary(t: TenantTx, customerId: string): Promise<void> {
  await t.tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.companyId, t.companyId), eq(customers.id, customerId)))
    .for('no key update');
}

/**
 * Clears the customer's current primary contact (any except `exceptId`). Returns the ids that
 * were cleared (zero or one, by the unique index), for the audit trail.
 */
export async function clearPrimaryContact(
  t: TenantTx,
  customerId: string,
  exceptId: string | null,
  userId: string,
): Promise<string[]> {
  const cleared = await t.tx
    .update(contacts)
    .set({ isPrimary: false, updatedBy: userId })
    .where(
      and(
        inCompany(t),
        eq(contacts.customerId, customerId),
        eq(contacts.isPrimary, true),
        exceptId === null ? undefined : ne(contacts.id, exceptId),
      ),
    )
    .returning({ id: contacts.id });
  return cleared.map((row) => row.id);
}

/** Inserts and returns the new id (callers re-read with `findContact` for the joined customer). */
export async function insertContact(
  t: TenantTx,
  values: ContactValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(contacts)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: contacts.id });
  if (!row) throw new Error('Contact insert returned no row');
  return row.id;
}

export async function updateContact(
  t: TenantTx,
  id: string,
  values: Partial<ContactValues> & { isActive?: boolean },
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(contacts)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(contacts.id, id)))
    .returning({ id: contacts.id });
  if (updated.length === 0) throw new Error(`Contact ${id} vanished inside its own transaction`);
}

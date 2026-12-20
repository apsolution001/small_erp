/**
 * Contact person queries. Every function takes a `TenantTx`, so it only runs inside a transaction
 * bound to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second
 * net).
 *
 * A contact person belongs to exactly ONE owner (customer, supplier or lead: the
 * `contacts_one_owner_ck` check). The three owner tables are joined with plain LEFT JOINs, each
 * limited to the same company (no correlated subqueries), so a row can never show another
 * company's owner. A row whose owner did not join (impossible while the service checks the owner's
 * company) is left out, as the former INNER JOIN did. The count runs over the same joins because
 * the search also matches the owner's name.
 */
import type { ContactOwnerType, OptionsResponse } from '@erp/shared';
import { and, asc, count, desc, eq, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { contacts, customers, leads, suppliers } from '../../../db/schema/index.js';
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

/** The partial unique indexes behind "at most one primary contact per customer / supplier". */
export const CONTACT_PRIMARY_UNIQUES = [
  'contacts_one_primary_uq',
  'contacts_supplier_one_primary_uq',
] as const;

/** Who a contact person belongs to. */
export interface ContactOwnerRef {
  type: ContactOwnerType;
  id: string;
}

/** The owner columns of a row: exactly one is set. */
export interface ContactOwnerColumns {
  customerId: string | null;
  supplierId: string | null;
  leadId: string | null;
}

/** The person's own columns (what its owner's form edits). */
export interface ContactPersonValues {
  name: string;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  isPrimary: boolean;
}

/** The stored columns a save writes. */
export type ContactValues = ContactOwnerColumns & ContactPersonValues;

export interface ContactRow extends ContactValues {
  id: string;
  customerCode: string | null;
  customerName: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  leadName: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** An active person of one owner, as its owner's form shows it. */
export interface OwnerContactRow extends ContactOwnerColumns, ContactPersonValues {
  id: string;
}

export type ContactSort = 'name' | 'owner';

/** List filters of the contract (`contactListQuerySchema`). */
export type ContactListQuery = ListQuery<ContactSort> & {
  ownerType?: ContactOwnerType | undefined;
  ownerId?: string | undefined;
};
export type ContactExportQuery = Omit<ContactListQuery, 'page' | 'pageSize'>;

/** The owner columns of `owner` (the other two NULL). */
export function ownerColumns(owner: ContactOwnerRef): ContactOwnerColumns {
  return {
    customerId: owner.type === 'CUSTOMER' ? owner.id : null,
    supplierId: owner.type === 'SUPPLIER' ? owner.id : null,
    leadId: owner.type === 'LEAD' ? owner.id : null,
  };
}

/** The owner of a saved row (the `contacts_one_owner_ck` check guarantees exactly one). */
export function ownerRefOf(row: ContactOwnerColumns): ContactOwnerRef {
  if (row.customerId !== null) return { type: 'CUSTOMER', id: row.customerId };
  if (row.supplierId !== null) return { type: 'SUPPLIER', id: row.supplierId };
  if (row.leadId !== null) return { type: 'LEAD', id: row.leadId };
  throw new Error('Contact row without an owner (contacts_one_owner_ck)');
}

function ownerColumn(type: ContactOwnerType) {
  if (type === 'CUSTOMER') return contacts.customerId;
  if (type === 'SUPPLIER') return contacts.supplierId;
  return contacts.leadId;
}

const personColumns = {
  id: contacts.id,
  customerId: contacts.customerId,
  supplierId: contacts.supplierId,
  leadId: contacts.leadId,
  name: contacts.name,
  designation: contacts.designation,
  mobile: contacts.mobile,
  email: contacts.email,
  isPrimary: contacts.isPrimary,
};

const columns = {
  ...personColumns,
  customerCode: customers.code,
  customerName: customers.name,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  leadName: leads.personName,
  isActive: contacts.isActive,
  createdAt: contacts.createdAt,
  updatedAt: contacts.updatedAt,
};

const ownerName = sql`coalesce(${customers.name}, ${suppliers.name}, ${leads.personName})`;

const spec = listSpec<ContactSort>({
  search: [
    contacts.name,
    contacts.mobile,
    contacts.email,
    customers.name,
    suppliers.name,
    leads.personName,
  ],
  sort: {
    name: sql`lower(${contacts.name})`,
    owner: sql`lower(${ownerName})`,
  },
  defaultSort: 'name',
  id: contacts.id,
  isActive: contacts.isActive,
});

const inCompany = (t: TenantTx) => eq(contacts.companyId, t.companyId);

/** The owner joined (one of the three LEFT JOINs found the same-company owner). */
const ownerJoined = sql`num_nonnulls(${customers.id}, ${suppliers.id}, ${leads.id}) = 1`;

const customerJoin = (t: TenantTx) =>
  and(eq(customers.id, contacts.customerId), eq(customers.companyId, t.companyId));
const supplierJoin = (t: TenantTx) =>
  and(eq(suppliers.id, contacts.supplierId), eq(suppliers.companyId, t.companyId));
const leadJoin = (t: TenantTx) =>
  and(eq(leads.id, contacts.leadId), eq(leads.companyId, t.companyId));

/** `contacts LEFT JOIN customers / suppliers / leads`, each of the same company. */
function selectContacts(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(contacts)
    .leftJoin(customers, customerJoin(t))
    .leftJoin(suppliers, supplierJoin(t))
    .leftJoin(leads, leadJoin(t));
}

function listFilter(t: TenantTx, query: Omit<ContactExportQuery, 'sort' | 'dir'>): SQL | undefined {
  return listWhere(spec, query, inCompany(t), ownerJoined, ownerFilter(query));
}

/** `ownerType` and / or `ownerId` (an id alone matches it as any of the three owners). */
function ownerFilter(query: Pick<ContactListQuery, 'ownerType' | 'ownerId'>): SQL | undefined {
  const { ownerType, ownerId } = query;
  if (ownerType !== undefined && ownerId !== undefined) return eq(ownerColumn(ownerType), ownerId);
  if (ownerType !== undefined) return isNotNull(ownerColumn(ownerType));
  if (ownerId === undefined) return undefined;
  return or(
    eq(contacts.customerId, ownerId),
    eq(contacts.supplierId, ownerId),
    eq(contacts.leadId, ownerId),
  );
}

async function countContacts(t: TenantTx, where: SQL | undefined): Promise<number> {
  const [row] = await t.tx
    .select({ total: count() })
    .from(contacts)
    .leftJoin(customers, customerJoin(t))
    .leftJoin(suppliers, supplierJoin(t))
    .leftJoin(leads, leadJoin(t))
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

/** Active contacts searched like the list (name, mobile, email, owner name). */
export function contactOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(contacts)
        .leftJoin(customers, customerJoin(t))
        .leftJoin(suppliers, supplierJoin(t))
        .leftJoin(leads, leadJoin(t))
        .where(listWhere(spec, { q: query.q, status: 'active' }, inCompany(t), ownerJoined))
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
 * (`FOR UPDATE OF contacts`, so the joined owner is never locked).
 */
export async function findContact(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ContactRow | null> {
  const query = selectContacts(t).where(and(inCompany(t), ownerJoined, eq(contacts.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: contacts }) : await query;
  return row ?? null;
}

/**
 * The ACTIVE people of one owner: primary first, then by name (any case), then id. `forUpdate`
 * locks those contact rows until the transaction ends (a save of the owner's form).
 */
export async function findOwnerContacts(
  t: TenantTx,
  owner: ContactOwnerRef,
  options: { forUpdate?: boolean } = {},
): Promise<OwnerContactRow[]> {
  const query = t.tx
    .select(personColumns)
    .from(contacts)
    .where(and(inCompany(t), eq(ownerColumn(owner.type), owner.id), eq(contacts.isActive, true)))
    .orderBy(desc(contacts.isPrimary), asc(sql`lower(${contacts.name})`), asc(contacts.id));
  return options.forUpdate === true ? query.for('update') : query;
}

/**
 * Serialises "make a contact primary" (and "add a person to a lead") per owner: locks the owner
 * row with `FOR NO KEY UPDATE` (conflicts only with itself and with writes to that owner, never
 * with the foreign-key checks of other inserts). Two users saving a primary contact for the same
 * customer at the same moment then run one after the other, so the second clears the first's
 * primary instead of failing on the unique index; a lead being converted (`FOR UPDATE`) and a
 * person being added to it run one after the other too.
 */
export async function lockContactOwner(t: TenantTx, owner: ContactOwnerRef): Promise<void> {
  if (owner.type === 'CUSTOMER') {
    await t.tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.companyId, t.companyId), eq(customers.id, owner.id)))
      .for('no key update');
  } else if (owner.type === 'SUPPLIER') {
    await t.tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, owner.id)))
      .for('no key update');
  } else {
    await t.tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.companyId, t.companyId), eq(leads.id, owner.id)))
      .for('no key update');
  }
}

/**
 * Clears the owner's current primary contact (any except `exceptId`). Returns the ids that were
 * cleared (zero or one, by the unique index), for the audit trail.
 */
export async function clearPrimaryContact(
  t: TenantTx,
  owner: ContactOwnerRef,
  exceptId: string | null,
  userId: string,
): Promise<string[]> {
  const cleared = await t.tx
    .update(contacts)
    .set({ isPrimary: false, updatedBy: userId })
    .where(
      and(
        inCompany(t),
        eq(ownerColumn(owner.type), owner.id),
        eq(contacts.isPrimary, true),
        exceptId === null ? undefined : ne(contacts.id, exceptId),
      ),
    )
    .returning({ id: contacts.id });
  return cleared.map((row) => row.id);
}

/** Inserts and returns the new id (callers re-read with `findContact` for the joined owner). */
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

/** Inserts many people at once (Excel import), returning nothing. Empty → no statement. */
export async function insertContacts(
  t: TenantTx,
  rows: readonly ContactValues[],
  userId: string,
): Promise<void> {
  if (rows.length === 0) return;
  await t.tx.insert(contacts).values(
    rows.map((values) => ({
      ...values,
      companyId: t.companyId,
      createdBy: userId,
      updatedBy: userId,
    })),
  );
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

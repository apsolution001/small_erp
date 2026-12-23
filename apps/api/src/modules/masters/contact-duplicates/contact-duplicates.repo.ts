/**
 * Duplicate mobile / email lookups (contract `masters/contact-duplicates.ts`). Every function
 * takes a `TenantTx`, so it only runs inside a transaction bound to the session's company, and
 * every query ALSO filters by `t.companyId` (RLS is the second net).
 *
 * - Exact equality on the normalised value the forms save with: `mobile = $1` (10-digit) and
 *   `lower(email) = $1` (the schemas store emails lower-case; `lower()` keeps an older mixed-case
 *   row matching).
 * - The record being edited is excluded: its own row, and for a customer / supplier / lead also
 *   the contact persons it owns (`contacts.customer_id / supplier_id / lead_id`). Excluding a
 *   contact person removes only that person.
 * - A contact person's owner is read through LEFT JOINs limited to the same company (as
 *   `crm/contact/contact.repo.ts`); a row whose owner did not join is left out.
 * - Leads have no `is_active` column: a lead counts as active while its stage is OPEN (owner,
 *   2026-12-23: Won and Lost leads are closed), so closed leads still show, after the open ones.
 * - Each kind answers at most `limit` rows, active first, then name (case-insensitive), then id.
 */
import type { DuplicateMatch, DuplicateRecordType } from '@erp/shared';
import { and, asc, desc, eq, ne, sql, type Column, type SQL } from 'drizzle-orm';
import { contacts, customers, leads, leadStages, suppliers } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { ownerRefOf } from '../../crm/contact/contact.repo.js';

export type DuplicateField = 'mobile' | 'email';

/** The record being edited (never its own duplicate). */
export interface DuplicateExclusion {
  type: DuplicateRecordType;
  id: string;
}

/** One normalised value to look up in one kind of record. */
export interface DuplicateLookup {
  field: DuplicateField;
  value: string;
  exclude: DuplicateExclusion | null;
  limit: number;
}

/** A finder of one record kind. */
export type DuplicateFinder = (t: TenantTx, lookup: DuplicateLookup) => Promise<DuplicateMatch[]>;

/** `column` equals the normalised value of `lookup.field`. */
function matchOn(lookup: DuplicateLookup, mobile: Column, email: Column): SQL {
  return lookup.field === 'mobile'
    ? eq(mobile, lookup.value)
    : sql`lower(${email}) = ${lookup.value}`;
}

/** The excluded id when the exclusion is of `type`; null otherwise. */
function excludedId(lookup: DuplicateLookup, type: DuplicateRecordType): string | null {
  return lookup.exclude?.type === type ? lookup.exclude.id : null;
}

/** Not the excluded record of `type` (no condition when another kind is excluded). */
function notExcluded(lookup: DuplicateLookup, type: DuplicateRecordType, id: Column) {
  const excluded = excludedId(lookup, type);
  return excluded === null ? undefined : ne(id, excluded);
}

/** Not owned by the excluded customer / supplier / lead (NULL owner columns never match it). */
function notOwnedByExcluded(lookup: DuplicateLookup, type: DuplicateRecordType, owner: Column) {
  const excluded = excludedId(lookup, type);
  return excluded === null ? undefined : sql`${owner} is distinct from ${excluded}`;
}

export const findCustomerDuplicates: DuplicateFinder = async (t, lookup) => {
  const rows = await t.tx
    .select({
      id: customers.id,
      name: customers.name,
      code: customers.code,
      isActive: customers.isActive,
    })
    .from(customers)
    .where(
      and(
        eq(customers.companyId, t.companyId),
        matchOn(lookup, customers.mobile, customers.email),
        notExcluded(lookup, 'CUSTOMER', customers.id),
      ),
    )
    .orderBy(desc(customers.isActive), asc(sql`lower(${customers.name})`), asc(customers.id))
    .limit(lookup.limit);
  return rows.map((row) => ({ type: 'CUSTOMER', ...row, owner: null }));
};

export const findSupplierDuplicates: DuplicateFinder = async (t, lookup) => {
  const rows = await t.tx
    .select({
      id: suppliers.id,
      name: suppliers.name,
      code: suppliers.code,
      isActive: suppliers.isActive,
    })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.companyId, t.companyId),
        matchOn(lookup, suppliers.mobile, suppliers.email),
        notExcluded(lookup, 'SUPPLIER', suppliers.id),
      ),
    )
    .orderBy(desc(suppliers.isActive), asc(sql`lower(${suppliers.name})`), asc(suppliers.id))
    .limit(lookup.limit);
  return rows.map((row) => ({ type: 'SUPPLIER', ...row, owner: null }));
};

/**
 * Leads have no is_active column: a lead is active while its stage is OPEN (Won and Lost leads are
 * closed). The stage is read with a same-company EXISTS (lead_stages has RLS too).
 */
const leadIsActive = sql<boolean>`exists (select 1 from ${leadStages} where ${leadStages.id} = ${leads.stageId} and ${leadStages.companyId} = ${leads.companyId} and ${leadStages.kind} = 'OPEN')`;

export const findLeadDuplicates: DuplicateFinder = async (t, lookup) => {
  const rows = await t.tx
    .select({ id: leads.id, name: leads.personName, isActive: leadIsActive })
    .from(leads)
    .where(
      and(
        eq(leads.companyId, t.companyId),
        matchOn(lookup, leads.mobile, leads.email),
        notExcluded(lookup, 'LEAD', leads.id),
      ),
    )
    .orderBy(desc(leadIsActive), asc(sql`lower(${leads.personName})`), asc(leads.id))
    .limit(lookup.limit);
  return rows.map((row) => ({ type: 'LEAD', ...row, code: null, owner: null }));
};

const contactOwnerName = sql<string>`coalesce(${customers.name}, ${suppliers.name}, ${leads.personName})`;

/** The owner joined (one of the three LEFT JOINs found the same-company owner). */
const contactOwnerJoined = sql`num_nonnulls(${customers.id}, ${suppliers.id}, ${leads.id}) = 1`;

function contactWhere(t: TenantTx, lookup: DuplicateLookup): SQL | undefined {
  return and(
    eq(contacts.companyId, t.companyId),
    contactOwnerJoined,
    matchOn(lookup, contacts.mobile, contacts.email),
    notExcluded(lookup, 'CONTACT_PERSON', contacts.id),
    notOwnedByExcluded(lookup, 'CUSTOMER', contacts.customerId),
    notOwnedByExcluded(lookup, 'SUPPLIER', contacts.supplierId),
    notOwnedByExcluded(lookup, 'LEAD', contacts.leadId),
  );
}

export const findContactPersonDuplicates: DuplicateFinder = async (t, lookup) => {
  const rows = await t.tx
    .select({
      id: contacts.id,
      name: contacts.name,
      isActive: contacts.isActive,
      customerId: contacts.customerId,
      supplierId: contacts.supplierId,
      leadId: contacts.leadId,
      ownerName: contactOwnerName,
    })
    .from(contacts)
    .leftJoin(
      customers,
      and(eq(customers.id, contacts.customerId), eq(customers.companyId, t.companyId)),
    )
    .leftJoin(
      suppliers,
      and(eq(suppliers.id, contacts.supplierId), eq(suppliers.companyId, t.companyId)),
    )
    .leftJoin(leads, and(eq(leads.id, contacts.leadId), eq(leads.companyId, t.companyId)))
    .where(contactWhere(t, lookup))
    .orderBy(desc(contacts.isActive), asc(sql`lower(${contacts.name})`), asc(contacts.id))
    .limit(lookup.limit);
  return rows.map((row) => ({
    type: 'CONTACT_PERSON',
    id: row.id,
    name: row.name,
    code: null,
    owner: { ...ownerRefOf(row), name: row.ownerName },
    isActive: row.isActive,
  }));
};

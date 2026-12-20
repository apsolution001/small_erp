/**
 * Customer queries. Every function takes a `TenantTx`, so it only runs inside a transaction bound
 * to the session's company, and every query ALSO filters by `t.companyId` (RLS is the second net).
 *
 * The payment term and the PRIMARY contact person are joined with plain LEFT JOINs (no correlated
 * subqueries), each limited to the same company, so a row can never show another company's term
 * or person. The primary join matches at most one row (the `contacts_one_primary_uq` partial
 * unique index), so it never repeats a customer.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { contacts, customers, paymentTerms } from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  searchCondition,
  type ListPage,
  type ListQuery,
} from '../../../core/list/list-page.js';
import { optionsPage } from '../../../core/list/options.js';
import type { ReferenceRow } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "code already used in this company" (any case). */
export const CUSTOMER_CODE_UNIQUE = 'customers_company_code_uq';

/** The stored columns a save writes (shipping columns are null when same as billing). */
export interface CustomerValues {
  code: string;
  name: string;
  mobile: string | null;
  email: string | null;
  gstin: string | null;
  billingAddress: string | null;
  billingCity: string | null;
  billingStateCode: string;
  billingPincode: string | null;
  shippingSameAsBilling: boolean;
  shippingAddress: string | null;
  shippingCity: string | null;
  shippingStateCode: string | null;
  shippingPincode: string | null;
  paymentTermId: string | null;
  /** Opening balance (customer owes us) and its date (null when the balance is 0). */
  openingBalance: string;
  openingBalanceDate: string | null;
}

export interface CustomerRow extends CustomerValues {
  id: string;
  /** Name of the linked payment term (null when none). */
  paymentTermName: string | null;
  /** Name of the active primary contact person (null when none). */
  primaryContact: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: customers.id,
  code: customers.code,
  name: customers.name,
  primaryContact: contacts.name,
  mobile: customers.mobile,
  email: customers.email,
  gstin: customers.gstin,
  billingAddress: customers.billingAddress,
  billingCity: customers.billingCity,
  billingStateCode: customers.billingStateCode,
  billingPincode: customers.billingPincode,
  shippingSameAsBilling: customers.shippingSameAsBilling,
  shippingAddress: customers.shippingAddress,
  shippingCity: customers.shippingCity,
  shippingStateCode: customers.shippingStateCode,
  shippingPincode: customers.shippingPincode,
  paymentTermId: customers.paymentTermId,
  paymentTermName: paymentTerms.name,
  openingBalance: customers.openingBalance,
  openingBalanceDate: customers.openingBalanceDate,
  isActive: customers.isActive,
  createdAt: customers.createdAt,
  updatedAt: customers.updatedAt,
};

export type CustomerSort = 'code' | 'name' | 'city';

const spec = listSpec<CustomerSort>({
  search: [
    customers.code,
    customers.name,
    customers.billingCity,
    customers.gstin,
    customers.mobile,
  ],
  sort: {
    code: customers.code,
    name: sql`lower(${customers.name})`,
    city: sql`lower(${customers.billingCity})`,
  },
  defaultSort: 'code',
  id: customers.id,
  isActive: customers.isActive,
});

const inCompany = (t: TenantTx) => eq(customers.companyId, t.companyId);

/** `customers LEFT JOIN payment_terms LEFT JOIN contacts` (the primary person), same company. */
function selectCustomers(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(customers)
    .leftJoin(
      paymentTerms,
      and(eq(paymentTerms.id, customers.paymentTermId), eq(paymentTerms.companyId, t.companyId)),
    )
    .leftJoin(
      contacts,
      and(
        eq(contacts.customerId, customers.id),
        eq(contacts.companyId, t.companyId),
        eq(contacts.isPrimary, true),
        eq(contacts.isActive, true),
      ),
    );
}

export function listCustomers(
  t: TenantTx,
  query: ListQuery<CustomerSort>,
): Promise<ListPage<CustomerRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      selectCustomers(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(customers, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allCustomers(
  t: TenantTx,
  query: Pick<ListQuery<CustomerSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<CustomerRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    selectCustomers(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = {
  id: customers.id,
  code: customers.code,
  name: customers.name,
  isActive: customers.isActive,
};

export function customerOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(customers)
        .where(
          and(inCompany(t), eq(customers.isActive, true), searchCondition(spec.search, query.q)),
        )
        .orderBy(asc(customers.code), asc(customers.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(customers)
        .where(and(inCompany(t), eq(customers.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One customer of the company, or null. `forUpdate` locks the customer row (only that table:
 * `FOR UPDATE OF customers`, so the joined payment term and person are never locked).
 */
export async function findCustomer(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<CustomerRow | null> {
  const query = selectCustomers(t).where(and(inCompany(t), eq(customers.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: customers }) : await query;
  return row ?? null;
}

/** For documents that reference a customer (invoices later): status + code. */
export async function findCustomerReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: customers.isActive, display: customers.code })
    .from(customers)
    .where(and(inCompany(t), eq(customers.id, id)));
  return row ?? null;
}

/** Inserts and returns the new id (callers re-read with `findCustomer` for the joined term). */
export async function insertCustomer(
  t: TenantTx,
  values: CustomerValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(customers)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: customers.id });
  if (!row) throw new Error('Customer insert returned no row');
  return row.id;
}

export async function updateCustomer(
  t: TenantTx,
  id: string,
  values: Partial<CustomerValues> & { isActive?: boolean },
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(customers)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(customers.id, id)))
    .returning({ id: customers.id });
  if (updated.length === 0) throw new Error(`Customer ${id} vanished inside its own transaction`);
}

/** Suggested next code: `CUST-0001`, `CUST-0002` … (editable by the user). */
export function nextCustomerCode(t: TenantTx): Promise<string> {
  return nextCode(
    t,
    { table: customers, code: customers.code, companyId: customers.companyId },
    CODE_PREFIXES.customer,
  );
}

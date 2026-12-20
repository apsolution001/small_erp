/**
 * Supplier queries (copies the UOM repo). Every function takes a `TenantTx`
 * (core/tenant/with-tenant.ts) and ALSO filters by `t.companyId`; RLS is the second safety net.
 *
 * The record embeds its payment term's name through a LEFT JOIN (never a correlated subquery: a
 * Drizzle column inside a subquery can render as a bare, ambiguous column name). The join also
 * filters the payment term by the company, so another company's term can never leak a name. The
 * PRIMARY contact person is joined the same way (same company, active, primary: at most one row by
 * the `contacts_supplier_one_primary_uq` partial unique index, so a supplier is never repeated).
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { contacts, paymentTerms, suppliers } from '../../../db/schema/index.js';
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
import type { CodeColumns } from '../../../core/masters/next-code.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "code already used in this company" (any case). */
export const SUPPLIER_CODE_UNIQUE = 'suppliers_company_code_uq';

/** Columns `nextCode` scans for the `SUPP-0001` suggestion. */
export const SUPPLIER_CODE_COLUMNS: CodeColumns = {
  table: suppliers,
  code: suppliers.code,
  companyId: suppliers.companyId,
};

const columns = {
  id: suppliers.id,
  code: suppliers.code,
  name: suppliers.name,
  primaryContact: contacts.name,
  mobile: suppliers.mobile,
  email: suppliers.email,
  gstin: suppliers.gstin,
  address: suppliers.address,
  city: suppliers.city,
  stateCode: suppliers.stateCode,
  pincode: suppliers.pincode,
  paymentTermId: suppliers.paymentTermId,
  paymentTermName: paymentTerms.name,
  tdsPct: suppliers.tdsPct,
  openingBalance: suppliers.openingBalance,
  openingBalanceDate: suppliers.openingBalanceDate,
  isActive: suppliers.isActive,
  createdAt: suppliers.createdAt,
  updatedAt: suppliers.updatedAt,
};

/** The editable fields, flat, exactly as stored (the service flattens the address block). */
export interface SupplierValues {
  code: string;
  name: string;
  mobile: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  stateCode: string;
  pincode: string | null;
  paymentTermId: string | null;
  /** TDS % on payments (`"1.00"`). */
  tdsPct: string;
  /** Opening balance (we owe the supplier) and its date (null when the balance is 0). */
  openingBalance: string;
  openingBalanceDate: string | null;
}

export interface SupplierRow extends SupplierValues {
  id: string;
  /** Name of the payment term (null when none is set). */
  paymentTermName: string | null;
  /** Name of the active primary contact person (null when none). */
  primaryContact: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type SupplierSort = 'code' | 'name' | 'city';

const spec = listSpec<SupplierSort>({
  search: [suppliers.code, suppliers.name, suppliers.city, suppliers.gstin, suppliers.mobile],
  sort: {
    code: suppliers.code,
    name: sql`lower(${suppliers.name})`,
    city: sql`lower(${suppliers.city})`,
  },
  defaultSort: 'code',
  id: suppliers.id,
  isActive: suppliers.isActive,
});

const inCompany = (t: TenantTx) => eq(suppliers.companyId, t.companyId);

/** SELECT … FROM suppliers LEFT JOIN payment_terms, contacts (primary; same company). */
function selectSuppliers(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(suppliers)
    .leftJoin(
      paymentTerms,
      and(eq(paymentTerms.id, suppliers.paymentTermId), eq(paymentTerms.companyId, t.companyId)),
    )
    .leftJoin(
      contacts,
      and(
        eq(contacts.supplierId, suppliers.id),
        eq(contacts.companyId, t.companyId),
        eq(contacts.isPrimary, true),
        eq(contacts.isActive, true),
      ),
    );
}

export function listSuppliers(
  t: TenantTx,
  query: ListQuery<SupplierSort>,
): Promise<ListPage<SupplierRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      selectSuppliers(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(suppliers, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allSuppliers(
  t: TenantTx,
  query: Pick<ListQuery<SupplierSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<SupplierRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    selectSuppliers(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

const optionColumns = {
  id: suppliers.id,
  code: suppliers.code,
  name: suppliers.name,
  isActive: suppliers.isActive,
};

export function supplierOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(suppliers)
        .where(
          and(inCompany(t), eq(suppliers.isActive, true), searchCondition(spec.search, query.q)),
        )
        .orderBy(asc(suppliers.code), asc(suppliers.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(suppliers)
        .where(and(inCompany(t), eq(suppliers.id, id)));
      return row ?? null;
    },
  });
}

/**
 * One supplier of the company, or null. `forUpdate` locks the supplier row (only; the payment
 * term and contact rows are not locked) until the transaction ends.
 */
export async function findSupplier(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<SupplierRow | null> {
  const query = selectSuppliers(t).where(and(inCompany(t), eq(suppliers.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: suppliers }) : await query;
  return row ?? null;
}

/** For other records that pick a supplier (purchase documents): status + code. */
export async function findSupplierReference(t: TenantTx, id: string): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: suppliers.isActive, display: suppliers.code })
    .from(suppliers)
    .where(and(inCompany(t), eq(suppliers.id, id)));
  return row ?? null;
}

/**
 * A payment term of THIS company (status + name), for the active-reference rule. Lives here
 * because the supplier needs it; payment terms have no code, so the name is what the user sees.
 */
export async function findPaymentTermReference(
  t: TenantTx,
  id: string,
): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: paymentTerms.isActive, display: paymentTerms.name })
    .from(paymentTerms)
    .where(and(eq(paymentTerms.companyId, t.companyId), eq(paymentTerms.id, id)));
  return row ?? null;
}

async function reload(t: TenantTx, id: string): Promise<SupplierRow> {
  const row = await findSupplier(t, id);
  if (!row) throw new Error(`Supplier ${id} vanished inside its own transaction`);
  return row;
}

/**
 * Inserts and returns the new id. Callers re-read with `findSupplier` once the supplier's contact
 * persons are saved too (the row embeds the primary person's name).
 */
export async function insertSupplier(
  t: TenantTx,
  values: SupplierValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(suppliers)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: suppliers.id });
  if (!row) throw new Error('Supplier insert returned no row');
  return row.id;
}

export async function updateSupplier(
  t: TenantTx,
  id: string,
  values: Partial<SupplierValues> & { isActive?: boolean },
  userId: string,
): Promise<SupplierRow> {
  const [row] = await t.tx
    .update(suppliers)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(suppliers.id, id)))
    .returning({ id: suppliers.id });
  if (!row) throw new Error(`Supplier ${id} vanished inside its own transaction`);
  return reload(t, row.id);
}

/**
 * Payment term queries (copy of the UOM reference repo). Every function takes a `TenantTx`
 * (core/tenant/with-tenant.ts) and ALSO filters by `t.companyId`; RLS is the second safety net.
 *
 * Payment terms have no code: the name is the key (unique per company, any case), so search, the
 * default sort and the dropdown all work on the name, and the dropdown option's `code` is null.
 */
import type { OptionsResponse } from '@erp/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { paymentTerms } from '../../../db/schema/index.js';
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
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

/** The unique index behind "name already used in this company" (any case). */
export const PAYMENT_TERM_NAME_UNIQUE = 'payment_terms_company_name_uq';

const columns = {
  id: paymentTerms.id,
  name: paymentTerms.name,
  days: paymentTerms.days,
  isActive: paymentTerms.isActive,
  createdAt: paymentTerms.createdAt,
  updatedAt: paymentTerms.updatedAt,
};

export interface PaymentTermRow {
  id: string;
  name: string;
  days: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentTermValues {
  name: string;
  days: number;
}

export type PaymentTermSort = 'name' | 'days';

const lowerName = sql`lower(${paymentTerms.name})`;

const spec = listSpec<PaymentTermSort>({
  search: [paymentTerms.name],
  sort: { name: lowerName, days: paymentTerms.days },
  defaultSort: 'name',
  id: paymentTerms.id,
  isActive: paymentTerms.isActive,
});

const inCompany = (t: TenantTx) => eq(paymentTerms.companyId, t.companyId);

export function listPaymentTerms(
  t: TenantTx,
  query: ListQuery<PaymentTermSort>,
): Promise<ListPage<PaymentTermRow>> {
  const where = listWhere(spec, query, inCompany(t));
  return listPage(query, {
    rows: (limit, offset) =>
      t.tx
        .select(columns)
        .from(paymentTerms)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(paymentTerms, where),
  });
}

/** Every row matching the list filters, in list order (export). */
export function allPaymentTerms(
  t: TenantTx,
  query: Pick<ListQuery<PaymentTermSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<PaymentTermRow[]> {
  const where = listWhere(spec, query, inCompany(t));
  return allRows((limit, offset) =>
    t.tx
      .select(columns)
      .from(paymentTerms)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** Dropdown option: no code column, so `code` is always null. */
const optionColumns = {
  id: paymentTerms.id,
  code: sql<string | null>`null::text`,
  name: paymentTerms.name,
  isActive: paymentTerms.isActive,
};

export function paymentTermOptions(
  t: TenantTx,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return optionsPage(query, {
    search: (limit) =>
      t.tx
        .select(optionColumns)
        .from(paymentTerms)
        .where(
          and(inCompany(t), eq(paymentTerms.isActive, true), searchCondition(spec.search, query.q)),
        )
        .orderBy(asc(lowerName), asc(paymentTerms.id))
        .limit(limit),
    byId: async (id) => {
      const [row] = await t.tx
        .select(optionColumns)
        .from(paymentTerms)
        .where(and(inCompany(t), eq(paymentTerms.id, id)));
      return row ?? null;
    },
  });
}

/** One payment term of the company, or null. `forUpdate` locks the row until the transaction ends. */
export async function findPaymentTerm(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<PaymentTermRow | null> {
  const query = t.tx
    .select(columns)
    .from(paymentTerms)
    .where(and(inCompany(t), eq(paymentTerms.id, id)));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/**
 * For masters that reference a payment term (Customer, Supplier): status + name, for the
 * active-reference rule (`assertActiveReferences`).
 */
export async function findPaymentTermReference(
  t: TenantTx,
  id: string,
): Promise<ReferenceRow | null> {
  const [row] = await t.tx
    .select({ isActive: paymentTerms.isActive, display: paymentTerms.name })
    .from(paymentTerms)
    .where(and(inCompany(t), eq(paymentTerms.id, id)));
  return row ?? null;
}

export async function insertPaymentTerm(
  t: TenantTx,
  values: PaymentTermValues,
  userId: string,
): Promise<PaymentTermRow> {
  const [row] = await t.tx
    .insert(paymentTerms)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning(columns);
  if (!row) throw new Error('Payment term insert returned no row');
  return row;
}

export async function updatePaymentTerm(
  t: TenantTx,
  id: string,
  values: Partial<PaymentTermValues> & { isActive?: boolean },
  userId: string,
): Promise<PaymentTermRow> {
  const [row] = await t.tx
    .update(paymentTerms)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(paymentTerms.id, id)))
    .returning(columns);
  if (!row) throw new Error(`Payment term ${id} vanished inside its own transaction`);
  return row;
}

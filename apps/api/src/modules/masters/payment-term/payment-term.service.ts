/**
 * Payment term business rules (copy of the UOM reference service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - no code: the NAME is unique per company in any case; a clash is a field error on `name`;
 * - `days` is 0–365 (shared schema + table check);
 * - an inactive term is "do not use for new work": never deleted, refused when newly selected on a
 *   customer / supplier (`findPaymentTermReference` + `assertActiveReferences`);
 * - another company's id is simply "not found" (404).
 */
import type { OptionsResponse, PaymentTerm } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  allPaymentTerms,
  findPaymentTerm,
  insertPaymentTerm,
  listPaymentTerms,
  PAYMENT_TERM_NAME_UNIQUE,
  paymentTermOptions,
  updatePaymentTerm,
  type PaymentTermRow,
  type PaymentTermSort,
  type PaymentTermValues,
} from './payment-term.repo.js';

const ENTITY = 'paymentTerm';
const NOT_FOUND = 'This payment term was not found. It may have been removed.';

export function toPaymentTerm(row: PaymentTermRow): PaymentTerm {
  return {
    id: row.id,
    name: row.name,
    days: row.days,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function duplicateName(name: string): AppError {
  return fieldErrors([
    {
      path: 'name',
      code: 'duplicate',
      message: `The name "${name}" is already used by another payment term. Use a different name.`,
    },
  ]);
}

/** Runs a write; a clash on the name's unique index becomes a field error. */
async function savingName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, PAYMENT_TERM_NAME_UNIQUE)) throw duplicateName(name);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<PaymentTermRow> {
  const row = await findPaymentTerm(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

export async function listPaymentTermPage(
  ctx: ServiceContext,
  query: ListQuery<PaymentTermSort>,
): Promise<ListPage<PaymentTerm>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listPaymentTerms(t, query));
  return { ...page, items: page.items.map(toPaymentTerm) };
}

export function listPaymentTermOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => paymentTermOptions(t, query));
}

export async function getPaymentTerm(ctx: ServiceContext, id: string): Promise<PaymentTerm> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findPaymentTerm(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toPaymentTerm(row);
}

export function createPaymentTerm(
  ctx: ServiceContext,
  input: PaymentTermValues,
): Promise<PaymentTerm> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const row = await insertPaymentTerm(t, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.paymentTerm.create',
        entityType: ENTITY,
        entityId: row.id,
        changes: createdFields({ name: row.name, days: row.days }),
      });
      return toPaymentTerm(row);
    }),
  );
}

export function updatePaymentTermRecord(
  ctx: ServiceContext,
  id: string,
  input: PaymentTermValues,
): Promise<PaymentTerm> {
  return savingName(input.name, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(before, input);
      if (!changes) return toPaymentTerm(before);
      const row = await updatePaymentTerm(t, id, input, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.paymentTerm.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toPaymentTerm(row);
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setPaymentTermActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<PaymentTerm> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toPaymentTerm(before);
    const row = await updatePaymentTerm(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.paymentTerm.activate' : 'masters.paymentTerm.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toPaymentTerm(row);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportPaymentTerms(
  ctx: ServiceContext,
  query: Pick<ListQuery<PaymentTermSort>, 'q' | 'status' | 'sort' | 'dir'>,
): Promise<PaymentTermRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allPaymentTerms(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.paymentTerm.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}

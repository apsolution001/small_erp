/**
 * Supplier business rules (copies the UOM service):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - a duplicate code (any case) is a field error on `code`; the code is auto-suggested
 *   (`SUPP-0001`, `nextSupplierCode`) and editable;
 * - GSTIN is optional; when given, its first two digits (GST state code) must equal the state of
 *   the address, else a field error on `gstin`;
 * - the payment term is optional; a NEWLY selected one must be an active payment term of the same
 *   company (`assertActiveReferences`), keeping the saved one is always allowed;
 * - an inactive supplier is "do not use for new work": never deleted;
 * - TDS % (0–100) and the opening balance (+ its date when above 0) are optional; once posted
 *   payments settle part of the opening balance, it can't drop below what they settled nor be
 *   dated after the first of them (`assertOpeningBalanceCovered`, under the supplier row lock);
 * - the supplier's contact persons are typed in its own form and saved with it, in the same
 *   transaction (`syncContactPersons`: full list, at most one primary, never deleted); a save that
 *   changes only the people still saves them. GET / create / update answer the supplier WITH its
 *   active people (`supplierDetailSchema`); lists carry the primary person's name only;
 * - another company's id is simply "not found" (404).
 */
import {
  INDIAN_STATES,
  type OptionsResponse,
  type Supplier,
  type SupplierDetail,
  type supplierInputSchema,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import { CODE_PREFIXES, nextCode } from '../../../core/masters/next-code.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { assertOpeningBalanceCovered } from '../../accounts/payment/payment-guards.js';
import { loadContactPersons, syncContactPersons } from '../../crm/contact/contact-persons.js';
import { openingBalanceValues, toMoneyScale } from '../opening-balance.js';
import {
  allSuppliers,
  findPaymentTermReference,
  findSupplier,
  insertSupplier,
  listSuppliers,
  SUPPLIER_CODE_COLUMNS,
  SUPPLIER_CODE_UNIQUE,
  supplierOptions,
  updateSupplier,
  type SupplierRow,
  type SupplierSort,
  type SupplierValues,
} from './supplier.repo.js';

const ENTITY = 'supplier';
const NOT_FOUND = 'This supplier was not found. It may have been removed.';

/** The validated request body (shared contract output). */
export type SupplierInputData = z.output<typeof supplierInputSchema>;

type ExportQuery = Pick<ListQuery<SupplierSort>, 'q' | 'status' | 'sort' | 'dir'>;

/** State name of a GST state code, or null when the code is not in the fixed list. */
export function stateName(code: string): string | null {
  return Object.hasOwn(INDIAN_STATES, code)
    ? INDIAN_STATES[code as keyof typeof INDIAN_STATES]
    : null;
}

export function toSupplier(row: SupplierRow): Supplier {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    primaryContact: row.primaryContact,
    mobile: row.mobile,
    email: row.email,
    gstin: row.gstin,
    address: {
      address: row.address,
      city: row.city,
      stateCode: row.stateCode,
      pincode: row.pincode,
    },
    paymentTerm:
      row.paymentTermId !== null && row.paymentTermName !== null
        ? { id: row.paymentTermId, name: row.paymentTermName }
        : null,
    tdsPct: row.tdsPct,
    openingBalance: row.openingBalance,
    openingBalanceDate: row.openingBalanceDate,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The flat, stored values of a validated body (the address block becomes columns). */
export function toSupplierValues(input: SupplierInputData): SupplierValues {
  return {
    code: input.code,
    name: input.name,
    mobile: input.mobile,
    email: input.email,
    gstin: input.gstin,
    address: input.address.address,
    city: input.address.city,
    stateCode: input.address.stateCode,
    pincode: input.address.pincode,
    paymentTermId: input.paymentTermId,
    tdsPct: toMoneyScale(input.tdsPct),
    ...openingBalanceValues(input),
  };
}

/**
 * GSTIN ↔ state rule: the first two digits of a GSTIN are the GST state code of the registration,
 * so they must equal the address state. Checked on every save (the pair is always consistent).
 */
export function assertGstinMatchesState(values: Pick<SupplierValues, 'gstin' | 'stateCode'>): void {
  if (values.gstin === null) return;
  const gstinState = values.gstin.slice(0, 2);
  if (gstinState === values.stateCode) return;
  const belongsTo = stateName(gstinState);
  throw fieldErrors([
    {
      path: 'gstin',
      code: 'gstin_state_mismatch',
      message:
        belongsTo === null
          ? `This GSTIN starts with ${gstinState}, which is not an Indian state code. Check the GSTIN.`
          : `This GSTIN belongs to ${belongsTo}. Check the GSTIN or the state.`,
    },
  ]);
}

function duplicateCode(code: string): AppError {
  return fieldErrors([
    {
      path: 'code',
      code: 'duplicate',
      message: `Code ${code} is already used by another supplier. Use a different code.`,
    },
  ]);
}

/** Runs a write; a clash on the code's unique index becomes a field error. */
async function savingCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, SUPPLIER_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<SupplierRow> {
  const row = await findSupplier(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

/** Newly selected payment term: must exist in this company and be active. */
function checkPaymentTerm(
  t: TenantTx,
  paymentTermId: string | null,
  savedId: string | null | undefined,
): Promise<void> {
  return assertActiveReferences([
    {
      path: 'paymentTermId',
      label: 'Payment term',
      id: paymentTermId,
      savedId,
      load: (id) => findPaymentTermReference(t, id),
    },
  ]);
}

export async function listSupplierPage(
  ctx: ServiceContext,
  query: ListQuery<SupplierSort>,
): Promise<ListPage<Supplier>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listSuppliers(t, query));
  return { ...page, items: page.items.map(toSupplier) };
}

export function listSupplierOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => supplierOptions(t, query));
}

/** The suggested next code (`SUPP-0001` …). A suggestion only: saving still checks uniqueness. */
export async function nextSupplierCode(ctx: ServiceContext): Promise<{ code: string }> {
  const code = await withTenant(ctx.db, ctx.scope.companyId, (t) =>
    nextCode(t, SUPPLIER_CODE_COLUMNS, CODE_PREFIXES.supplier),
  );
  return { code };
}

/** The supplier (re-read: the primary person may have just changed) with its active people. */
async function detailOf(t: TenantTx, id: string): Promise<SupplierDetail> {
  const row = await findSupplier(t, id);
  if (!row) throw new Error(`Supplier ${id} vanished inside its own transaction`);
  const contactPersons = await loadContactPersons(t, { type: 'SUPPLIER', id });
  return { ...toSupplier(row), contactPersons };
}

export function getSupplier(ctx: ServiceContext, id: string): Promise<SupplierDetail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findSupplier(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const contactPersons = await loadContactPersons(t, { type: 'SUPPLIER', id });
    return { ...toSupplier(row), contactPersons };
  });
}

export function createSupplier(
  ctx: ServiceContext,
  input: SupplierInputData,
): Promise<SupplierDetail> {
  const values = toSupplierValues(input);
  assertGstinMatchesState(values);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await checkPaymentTerm(t, values.paymentTermId, null);
      const id = await insertSupplier(t, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.supplier.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields(values),
      });
      const owner = { type: 'SUPPLIER', id } as const;
      await syncContactPersons(t, ctx.scope, owner, input.contactPersons);
      return detailOf(t, id);
    }),
  );
}

/**
 * Full update (the body is the whole record, people included). Audits only the changed fields;
 * the supplier row is written only when one of its own fields changed, the people either way.
 */
export function updateSupplierRecord(
  ctx: ServiceContext,
  id: string,
  input: SupplierInputData,
): Promise<SupplierDetail> {
  const values = toSupplierValues(input);
  assertGstinMatchesState(values);
  return savingCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      const changes = changedFields(before, values);
      if (changes) {
        await checkPaymentTerm(t, values.paymentTermId, before.paymentTermId);
        await assertOpeningBalanceCovered(t, id, values);
        await updateSupplier(t, id, values, ctx.scope.userId);
        await writeAudit(t.tx, ctx.scope, {
          action: 'masters.supplier.update',
          entityType: ENTITY,
          entityId: id,
          changes,
        });
      }
      await syncContactPersons(t, ctx.scope, { type: 'SUPPLIER', id }, input.contactPersons);
      return detailOf(t, id);
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setSupplierActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Supplier> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toSupplier(before);
    const row = await updateSupplier(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.supplier.activate' : 'masters.supplier.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toSupplier(row);
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportSuppliers(ctx: ServiceContext, query: ExportQuery): Promise<SupplierRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allSuppliers(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.supplier.export',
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

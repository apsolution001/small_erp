/**
 * Customer business rules (copied from the UOM reference service, plus):
 * - `shippingSameAsBilling: true` stores the shipping columns as NULL (any shipping sent is
 *   ignored); `false` needs a shipping address (field error on `shipping`);
 * - a GSTIN's first two digits are its GST state code and must equal the billing state code
 *   (field error on `gstin`);
 * - the payment term, when NEWLY selected, must be an active term of the same company
 *   (`assertActiveReferences`; keeping the saved one is always allowed);
 * - a duplicate code (any case) is a field error on `code`;
 * - the opening balance may not drop below what posted receipts already settled of it, nor be
 *   dated after the first of them (`assertCustomerOpeningBalanceCovered`, under the row lock);
 * - the customer's contact persons are typed in its own form and saved with it, in the same
 *   transaction (`syncContactPersons`: full list, at most one primary, never deleted); a save that
 *   changes only the people still saves them. GET / create / update answer the customer WITH its
 *   active people (`customerDetailSchema`); lists carry the primary person's name only;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import {
  INDIAN_STATES,
  type Customer,
  type CustomerDetail,
  type customerInputSchema,
  type OptionsResponse,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage, ListQuery } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { RequestScope, ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { assertCustomerOpeningBalanceCovered } from '../../accounts/receipt/receipt-guards.js';
import {
  loadContactPersons,
  syncContactPersons,
  type ContactPersonLine,
  type SyncContactPersonsOptions,
} from '../../crm/contact/contact-persons.js';
import { openingBalanceValues } from '../opening-balance.js';
import { findPaymentTermReference } from '../payment-term/payment-term.repo.js';
import {
  allCustomers,
  CUSTOMER_CODE_UNIQUE,
  customerOptions,
  findCustomer,
  insertCustomer,
  listCustomers,
  nextCustomerCode,
  updateCustomer,
  type CustomerRow,
  type CustomerSort,
  type CustomerValues,
} from './customer.repo.js';

const ENTITY = 'customer';
const NOT_FOUND = 'This customer was not found. It may have been removed.';

/** A parsed (validated) customer body. */
export type CustomerData = z.output<typeof customerInputSchema>;

type ExportQuery = Pick<ListQuery<CustomerSort>, 'q' | 'status' | 'sort' | 'dir'>;

/** The state name of a GST state code, or the code itself when it is not in the fixed list. */
export function stateName(code: string): string {
  return (INDIAN_STATES as Readonly<Record<string, string>>)[code] ?? `state code ${code}`;
}

export function toCustomer(row: CustomerRow): Customer {
  // The `customers_shipping_ck` check guarantees a shipping state whenever shipping differs.
  const shipping =
    row.shippingSameAsBilling || row.shippingStateCode === null
      ? null
      : {
          address: row.shippingAddress,
          city: row.shippingCity,
          stateCode: row.shippingStateCode,
          pincode: row.shippingPincode,
        };
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    primaryContact: row.primaryContact,
    mobile: row.mobile,
    email: row.email,
    gstin: row.gstin,
    paymentTerm:
      row.paymentTermId !== null && row.paymentTermName !== null
        ? { id: row.paymentTermId, name: row.paymentTermName }
        : null,
    billing: {
      address: row.billingAddress,
      city: row.billingCity,
      stateCode: row.billingStateCode,
      pincode: row.billingPincode,
    },
    shippingSameAsBilling: row.shippingSameAsBilling,
    shipping,
    openingBalance: row.openingBalance,
    openingBalanceDate: row.openingBalanceDate,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Rules the shared schema cannot express (they span fields). Empty when the input is fine. */
export function customerRuleIssues(input: CustomerData): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (!input.shippingSameAsBilling && input.shipping === null) {
    issues.push({
      path: 'shipping',
      code: 'required',
      message: 'Enter the shipping address, or tick Same as billing.',
    });
  }
  if (input.gstin !== null) {
    const gstinState = input.gstin.slice(0, 2);
    if (gstinState !== input.billing.stateCode) {
      issues.push({
        path: 'gstin',
        code: 'gstin_state_mismatch',
        message: `This GSTIN belongs to ${stateName(gstinState)}. Check the GSTIN or the billing state.`,
      });
    }
  }
  return issues;
}

/** The columns a save stores. Same as billing → the shipping columns are NULL. */
export function toValues(input: CustomerData): CustomerValues {
  const shipping = input.shippingSameAsBilling ? null : input.shipping;
  return {
    code: input.code,
    name: input.name,
    mobile: input.mobile,
    email: input.email,
    gstin: input.gstin,
    billingAddress: input.billing.address,
    billingCity: input.billing.city,
    billingStateCode: input.billing.stateCode,
    billingPincode: input.billing.pincode,
    shippingSameAsBilling: input.shippingSameAsBilling,
    shippingAddress: shipping?.address ?? null,
    shippingCity: shipping?.city ?? null,
    shippingStateCode: shipping?.stateCode ?? null,
    shippingPincode: shipping?.pincode ?? null,
    paymentTermId: input.paymentTermId,
    ...openingBalanceValues(input),
  };
}

/** Validates the cross-field rules (field errors), then returns the values to store. */
export function validCustomerValues(input: CustomerData): CustomerValues {
  const issues = customerRuleIssues(input);
  if (issues.length > 0) throw fieldErrors(issues);
  return toValues(input);
}

function duplicateCode(code: string): AppError {
  return fieldErrors([
    {
      path: 'code',
      code: 'duplicate',
      message: `Code ${code} is already used by another customer. Use a different code.`,
    },
  ]);
}

/**
 * Runs a write; a clash on the code's unique index becomes a field error on `code`. Wrap the
 * WHOLE transaction (the violation aborts it, so it can only be translated once it has ended).
 */
export async function savingCustomerCode<T>(code: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, CUSTOMER_CODE_UNIQUE)) throw duplicateCode(code);
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<CustomerRow> {
  const row = await findCustomer(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<CustomerRow> {
  const row = await findCustomer(t, id);
  if (!row) throw new Error(`Customer ${id} vanished inside its own transaction`);
  return row;
}

function assertPaymentTerm(
  t: TenantTx,
  paymentTermId: string | null,
  savedId?: string | null,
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

export async function listCustomerPage(
  ctx: ServiceContext,
  query: ListQuery<CustomerSort>,
): Promise<ListPage<Customer>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listCustomers(t, query));
  return { ...page, items: page.items.map(toCustomer) };
}

export function listCustomerOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => customerOptions(t, query));
}

export async function suggestCustomerCode(ctx: ServiceContext): Promise<{ code: string }> {
  const code = await withTenant(ctx.db, ctx.scope.companyId, (t) => nextCustomerCode(t));
  return { code };
}

/** The customer (re-read: the primary person may have just changed) with its active people. */
async function detailOf(t: TenantTx, id: string): Promise<CustomerDetail> {
  const row = await reread(t, id);
  const contactPersons = await loadContactPersons(t, { type: 'CUSTOMER', id });
  return { ...toCustomer(row), contactPersons };
}

export function getCustomer(ctx: ServiceContext, id: string): Promise<CustomerDetail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findCustomer(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const contactPersons = await loadContactPersons(t, { type: 'CUSTOMER', id });
    return { ...toCustomer(row), contactPersons };
  });
}

/**
 * Creates a customer INSIDE an existing tenant transaction (the Customer API, and a lead's
 * "Convert to customer"): payment term check, insert, audit `masters.customer.create`, then its
 * contact persons (`syncContactPersons`; `options.adoptFromLeadId` moves a converted lead's
 * people). `values` come from `validCustomerValues`; wrap the transaction in `savingCustomerCode`.
 */
export async function insertCustomerRecord(
  t: TenantTx,
  scope: RequestScope,
  values: CustomerValues,
  contactPersons: readonly ContactPersonLine[],
  options: SyncContactPersonsOptions = {},
): Promise<CustomerDetail> {
  await assertPaymentTerm(t, values.paymentTermId);
  const id = await insertCustomer(t, values, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'masters.customer.create',
    entityType: ENTITY,
    entityId: id,
    changes: createdFields(values),
  });
  await syncContactPersons(t, scope, { type: 'CUSTOMER', id }, contactPersons, options);
  return detailOf(t, id);
}

export function createCustomer(ctx: ServiceContext, input: CustomerData): Promise<CustomerDetail> {
  const values = validCustomerValues(input);
  return savingCustomerCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, (t) =>
      insertCustomerRecord(t, ctx.scope, values, input.contactPersons),
    ),
  );
}

/**
 * Full update (the body is the whole record, people included). The customer row is written and
 * audited only when one of its own fields changed; the people are saved either way.
 */
export function updateCustomerRecord(
  ctx: ServiceContext,
  id: string,
  input: CustomerData,
): Promise<CustomerDetail> {
  const values = validCustomerValues(input);
  return savingCustomerCode(values.code, () =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      const before = await existing(t, id);
      await assertPaymentTerm(t, values.paymentTermId, before.paymentTermId);
      const changes = changedFields(before, values);
      if (changes) {
        await assertCustomerOpeningBalanceCovered(t, id, values);
        await updateCustomer(t, id, values, ctx.scope.userId);
        await writeAudit(t.tx, ctx.scope, {
          action: 'masters.customer.update',
          entityType: ENTITY,
          entityId: id,
          changes,
        });
      }
      await syncContactPersons(t, ctx.scope, { type: 'CUSTOMER', id }, input.contactPersons);
      return detailOf(t, id);
    }),
  );
}

/** Deactivate / activate. Already in that state: no change, no audit row. */
export function setCustomerActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Customer> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toCustomer(before);
    await updateCustomer(t, id, { isActive }, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'masters.customer.activate' : 'masters.customer.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: { isActive: { from: before.isActive, to: isActive } },
    });
    return toCustomer(await reread(t, id));
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportCustomers(ctx: ServiceContext, query: ExportQuery): Promise<CustomerRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allCustomers(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.customer.export',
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

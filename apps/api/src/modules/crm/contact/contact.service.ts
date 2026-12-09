/**
 * Contact business rules (CRM; copied from the customer master service, plus):
 * - the customer, when NEWLY selected, must be an active customer of the same company
 *   (`assertActiveReferences`; keeping the saved one is always allowed, so old contacts of a
 *   deactivated customer stay editable);
 * - at most one primary contact per customer: saving a contact as primary clears the customer's
 *   previous primary in the same transaction (audited on that contact), serialised per customer
 *   by a lock on the customer row;
 * - an inactive contact cannot be made primary (field error on `isPrimary`), and deactivating a
 *   primary contact clears its primary flag; activating does not restore it;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import type { Contact, contactInputSchema, OptionsResponse } from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findCustomerReference } from '../../masters/customer/customer.repo.js';
import {
  allContacts,
  clearPrimaryContact,
  CONTACT_PRIMARY_UNIQUE,
  contactOptions,
  findContact,
  insertContact,
  listContacts,
  lockCustomerForPrimary,
  updateContact,
  type ContactExportQuery,
  type ContactListQuery,
  type ContactRow,
  type ContactValues,
} from './contact.repo.js';

const ENTITY = 'contact';
const NOT_FOUND = 'This contact was not found. It may have been removed.';

/** A parsed (validated) contact body. */
export type ContactData = z.output<typeof contactInputSchema>;

export function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    customer: { id: row.customerId, code: row.customerCode, name: row.customerName },
    name: row.name,
    designation: row.designation,
    mobile: row.mobile,
    email: row.email,
    isPrimary: row.isPrimary,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toValues(input: ContactData): ContactValues {
  return {
    customerId: input.customerId,
    name: input.name,
    designation: input.designation,
    mobile: input.mobile,
    email: input.email,
    isPrimary: input.isPrimary,
  };
}

/**
 * Runs a write; a clash on the one-primary index becomes a field error. The customer lock makes
 * this unreachable in normal use; it stays so a clash can never surface as a generic conflict.
 */
async function savingPrimary<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, CONTACT_PRIMARY_UNIQUE)) {
      throw fieldErrors([
        {
          path: 'isPrimary',
          code: 'primary_conflict',
          message: 'Another primary contact was just saved for this customer. Try again.',
        },
      ]);
    }
    throw error;
  }
}

async function existing(t: TenantTx, id: string): Promise<ContactRow> {
  const row = await findContact(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reread(t: TenantTx, id: string): Promise<ContactRow> {
  const row = await findContact(t, id);
  if (!row) throw new Error(`Contact ${id} vanished inside its own transaction`);
  return row;
}

function assertCustomer(t: TenantTx, customerId: string, savedId?: string): Promise<void> {
  return assertActiveReferences([
    {
      path: 'customerId',
      label: 'Customer',
      id: customerId,
      savedId,
      load: (id) => findCustomerReference(t, id),
    },
  ]);
}

/**
 * Makes room for a new primary contact of `customerId`: locks the customer, clears its current
 * primary (except `selfId`) and audits each cleared contact.
 */
async function takePrimary(
  t: TenantTx,
  ctx: ServiceContext,
  customerId: string,
  selfId: string | null,
): Promise<void> {
  await lockCustomerForPrimary(t, customerId);
  const cleared = await clearPrimaryContact(t, customerId, selfId, ctx.scope.userId);
  for (const id of cleared) {
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.contact.update',
      entityType: ENTITY,
      entityId: id,
      changes: { isPrimary: { from: true, to: false } },
    });
  }
}

export async function listContactPage(
  ctx: ServiceContext,
  query: ContactListQuery,
): Promise<ListPage<Contact>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listContacts(t, query));
  return { ...page, items: page.items.map(toContact) };
}

export function listContactOptions(
  ctx: ServiceContext,
  query: { q?: string | undefined; include?: string | undefined },
): Promise<OptionsResponse> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => contactOptions(t, query));
}

export async function getContact(ctx: ServiceContext, id: string): Promise<Contact> {
  const row = await withTenant(ctx.db, ctx.scope.companyId, (t) => findContact(t, id));
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toContact(row);
}

export function createContact(ctx: ServiceContext, input: ContactData): Promise<Contact> {
  const values = toValues(input);
  return savingPrimary(() =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await assertCustomer(t, values.customerId);
      if (values.isPrimary) await takePrimary(t, ctx, values.customerId, null);
      const id = await insertContact(t, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.contact.create',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields(values),
      });
      return toContact(await reread(t, id));
    }),
  );
}

export function updateContactRecord(
  ctx: ServiceContext,
  id: string,
  input: ContactData,
): Promise<Contact> {
  const values = toValues(input);
  return savingPrimary(() =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      // Lock order is always customer → contact (also in create / clear), so two saves never
      // wait on each other in a cycle.
      if (values.isPrimary) await lockCustomerForPrimary(t, values.customerId);
      const before = await existing(t, id);
      await assertCustomer(t, values.customerId, before.customerId);
      if (values.isPrimary && !before.isActive) {
        throw fieldErrors([
          {
            path: 'isPrimary',
            code: 'inactive_primary',
            message: 'An inactive contact cannot be the primary contact. Activate it first.',
          },
        ]);
      }
      const changes = changedFields(before, values);
      if (!changes) return toContact(before);
      const becomesPrimary =
        values.isPrimary && (!before.isPrimary || before.customerId !== values.customerId);
      if (becomesPrimary) await takePrimary(t, ctx, values.customerId, id);
      await updateContact(t, id, values, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'crm.contact.update',
        entityType: ENTITY,
        entityId: id,
        changes,
      });
      return toContact(await reread(t, id));
    }),
  );
}

/**
 * Deactivate / activate. Already in that state: no change, no audit row. Deactivating a primary
 * contact also clears its primary flag (the customer then has no primary until one is chosen).
 */
export function setContactActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
): Promise<Contact> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    if (before.isActive === isActive) return toContact(before);
    const clearsPrimary = !isActive && before.isPrimary;
    await updateContact(
      t,
      id,
      clearsPrimary ? { isActive, isPrimary: false } : { isActive },
      ctx.scope.userId,
    );
    await writeAudit(t.tx, ctx.scope, {
      action: isActive ? 'crm.contact.activate' : 'crm.contact.deactivate',
      entityType: ENTITY,
      entityId: id,
      changes: {
        isActive: { from: before.isActive, to: isActive },
        ...(clearsPrimary ? { isPrimary: { from: true, to: false } } : {}),
      },
    });
    return toContact(await reread(t, id));
  });
}

/** Every row of the current filters (all pages), audited as one export. */
export function exportContacts(
  ctx: ServiceContext,
  query: ContactExportQuery,
): Promise<ContactRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allContacts(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'crm.contact.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status,
          customerId: query.customerId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}

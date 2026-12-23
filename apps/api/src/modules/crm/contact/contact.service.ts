/**
 * Contact person business rules (CRM → Contact Persons; copied from the customer master service,
 * plus). A person belongs to exactly ONE owner: a customer, a supplier or a lead (owner,
 * 2026-12-20). The owners' own forms save their people through `contact-persons.ts`; this screen
 * lists everyone and may add or edit one person at a time:
 * - the owner, when NEWLY chosen, must be an active customer / supplier of the same company
 *   (`assertActiveReferences`) or a lead of the same company with no customer yet; keeping the
 *   saved owner is always allowed, so old people of a deactivated customer (or of a converted
 *   lead) stay editable;
 * - a lead's person can never be primary (the lead's own person is its main person): field error
 *   on `isPrimary`;
 * - at most one primary per customer / supplier: saving a person as primary clears the owner's
 *   previous primary in the same transaction (audited on that person). Every save locks the owner
 *   row first (`lockContactOwner`), which serialises primaries per owner and a person added to a
 *   lead against that lead's conversion;
 * - an inactive person cannot be made primary (field error on `isPrimary`), and deactivating a
 *   primary person clears its primary flag; activating does not restore it;
 * - every change is audited in the same transaction; another company's id is "not found" (404).
 */
import type { Contact, ContactOwner, contactInputSchema, OptionsResponse } from '@erp/shared';
import type { z } from 'zod';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import { findCustomerReference } from '../../masters/customer/customer.repo.js';
import { findSupplierReference } from '../../masters/supplier/supplier.repo.js';
import { findLeadReference } from '../lead/lead.repo.js';
import {
  allContacts,
  clearPrimaryContact,
  CONTACT_PRIMARY_UNIQUES,
  contactOptions,
  findContact,
  insertContact,
  listContacts,
  lockContactOwner,
  ownerColumns,
  ownerRefOf,
  updateContact,
  type ContactExportQuery,
  type ContactListQuery,
  type ContactOwnerRef,
  type ContactRow,
  type ContactValues,
} from './contact.repo.js';

const ENTITY = 'contact';
const NOT_FOUND = 'This contact was not found. It may have been removed.';

/** A parsed (validated) contact body. */
export type ContactData = z.output<typeof contactInputSchema>;

/** The owner as a row shows it: a customer's / supplier's code and name, a lead's person name. */
export function contactOwnerOf(row: ContactRow): ContactOwner {
  const owner = ownerRefOf(row);
  if (owner.type === 'CUSTOMER') {
    return { ...owner, code: row.customerCode, name: row.customerName ?? '' };
  }
  if (owner.type === 'SUPPLIER') {
    return { ...owner, code: row.supplierCode, name: row.supplierName ?? '' };
  }
  return { ...owner, code: null, name: row.leadName ?? '' };
}

export function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    owner: contactOwnerOf(row),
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

export function ownerOfInput(input: ContactData): ContactOwnerRef {
  return { type: input.ownerType, id: input.ownerId };
}

export function toValues(input: ContactData): ContactValues {
  return {
    ...ownerColumns(ownerOfInput(input)),
    name: input.name,
    designation: input.designation,
    mobile: input.mobile,
    email: input.email,
    isPrimary: input.isPrimary,
  };
}

/**
 * Runs a write; a clash on a one-primary index becomes a field error. The owner lock makes this
 * unreachable in normal use; it stays so a clash can never surface as a generic conflict.
 */
async function savingPrimary<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (CONTACT_PRIMARY_UNIQUES.some((index) => isUniqueViolation(error, index))) {
      throw fieldErrors([
        {
          path: 'isPrimary',
          code: 'primary_conflict',
          message: 'Another primary contact was just saved for this owner. Try again.',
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

const sameOwner = (a: ContactOwnerRef, b: ContactOwnerRef | null) =>
  b !== null && a.type === b.type && a.id === b.id;

/** A NEWLY chosen lead: of this company and not yet for a customer (field errors on `ownerId`). */
async function assertOpenLead(t: TenantTx, leadId: string): Promise<void> {
  const lead = await findLeadReference(t, leadId);
  if (!lead) {
    throw fieldErrors([
      {
        path: 'ownerId',
        code: 'reference_not_found',
        message: 'Lead not found. Choose one from the list.',
      },
    ]);
  }
  if (lead.customerId !== null) {
    throw fieldErrors([
      {
        path: 'ownerId',
        code: 'reference_inactive',
        message: `Lead ${lead.personName} is for a customer (converted or chosen on the lead). Choose the customer instead.`,
      },
    ]);
  }
}

/** The owner, when NEWLY chosen, must be usable for new work (rules in the header). */
async function assertOwner(
  t: TenantTx,
  owner: ContactOwnerRef,
  saved: ContactOwnerRef | null,
): Promise<void> {
  if (sameOwner(owner, saved)) return;
  if (owner.type === 'LEAD') {
    await assertOpenLead(t, owner.id);
    return;
  }
  const isCustomer = owner.type === 'CUSTOMER';
  await assertActiveReferences([
    {
      path: 'ownerId',
      label: isCustomer ? 'Customer' : 'Supplier',
      id: owner.id,
      load: (id) => (isCustomer ? findCustomerReference(t, id) : findSupplierReference(t, id)),
    },
  ]);
}

/** The primary rules the shared schema cannot express (they depend on the owner / the row). */
function assertPrimaryAllowed(values: ContactValues, isActive: boolean): void {
  if (!values.isPrimary) return;
  if (values.leadId !== null) {
    throw fieldErrors([
      {
        path: 'isPrimary',
        code: 'lead_primary',
        message: 'A lead’s contact person can’t be primary: the lead’s own person is its main one.',
      },
    ]);
  }
  if (!isActive) {
    throw fieldErrors([
      {
        path: 'isPrimary',
        code: 'inactive_primary',
        message: 'An inactive contact cannot be the primary contact. Activate it first.',
      },
    ]);
  }
}

/**
 * Makes room for a new primary person of `owner` (already locked): clears its current primary
 * (except `selfId`) and audits each cleared person.
 */
async function takePrimary(
  t: TenantTx,
  ctx: ServiceContext,
  owner: ContactOwnerRef,
  selfId: string | null,
): Promise<void> {
  const cleared = await clearPrimaryContact(t, owner, selfId, ctx.scope.userId);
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
  const owner = ownerOfInput(input);
  const values = toValues(input);
  assertPrimaryAllowed(values, true);
  return savingPrimary(() =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      await lockContactOwner(t, owner);
      await assertOwner(t, owner, null);
      if (values.isPrimary) await takePrimary(t, ctx, owner, null);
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
  const owner = ownerOfInput(input);
  const values = toValues(input);
  return savingPrimary(() =>
    withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      // Lock order is always owner → contact (also in create and in the owners' forms), so two
      // saves never wait on each other in a cycle.
      await lockContactOwner(t, owner);
      const before = await existing(t, id);
      const savedOwner = ownerRefOf(before);
      await assertOwner(t, owner, savedOwner);
      assertPrimaryAllowed(values, before.isActive);
      const changes = changedFields(before, values);
      if (!changes) return toContact(before);
      const becomesPrimary =
        values.isPrimary && (!before.isPrimary || !sameOwner(owner, savedOwner));
      if (becomesPrimary) await takePrimary(t, ctx, owner, id);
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
 * person also clears its primary flag (the owner then has no primary until one is chosen).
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
          ownerType: query.ownerType ?? null,
          ownerId: query.ownerId ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}

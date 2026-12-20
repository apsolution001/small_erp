/**
 * Contact persons typed ONCE, inside their owner's own form (owner decision 2026-12-20, "remove
 * double entry"). An owner is a customer, a supplier or a lead; CRM → Contact Persons lists
 * everyone. The customer, supplier and lead services call these INSIDE their own `withTenant`
 * transaction, so the owner, its people and every audit row commit or roll back together.
 *
 * Rules of `syncContactPersons` (the form sends the FULL list, contract `crm/contact-persons.ts`):
 * - a line with an `id` updates that person (only when something changed); a line without one adds
 *   a person; an ACTIVE person of the owner left out of the list is deactivated and loses its
 *   primary flag. Nothing is ever deleted (history stays);
 * - a line `id` must be an active person of this owner, else a field error on
 *   `contactPersons.<i>.name`. On "Convert to customer" (`adoptFromLeadId`) the lead's active
 *   people are accepted too and are MOVED to the customer (lead_id → null, customer_id → new id);
 * - a lead's people are never primary (its own person is its main person): `isPrimary` is ignored;
 * - customer / supplier: at most one primary (the contract refuses two). The owner row is locked
 *   (`lockContactOwner`) before any primary changes, and every person that stops being primary is
 *   written BEFORE the new primary, so the partial unique index never trips mid-save;
 * - every insert / update / deactivation writes its own audit row (`crm.contact.create`,
 *   `crm.contact.update`, `crm.contact.deactivate`, entity `contact`). No change → no write, no
 *   audit.
 */
import type { ContactPerson } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { RequestScope } from '../../../core/tenant/request-scope.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  findOwnerContacts,
  insertContact,
  lockContactOwner,
  ownerColumns,
  updateContact,
  type ContactOwnerRef,
  type ContactPersonValues,
  type ContactValues,
  type OwnerContactRow,
} from './contact.repo.js';

const ENTITY = 'contact';
const PERSON_NOT_FOUND = 'This person was not found. Reload the page.';

/** One parsed line of an owner's "Contact persons" (a lead's lines carry no `isPrimary`). */
export interface ContactPersonLine {
  id: string | null;
  name: string;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  isPrimary?: boolean;
}

export interface SyncContactPersonsOptions {
  /** "Convert to customer": this lead's active people may be listed (by id) and are moved. */
  adoptFromLeadId?: string;
}

/** A line matched to the saved person it edits (null → a new person). */
interface PlannedLine {
  saved: OwnerContactRow | null;
  values: ContactPersonValues;
}

function toContactPerson(row: OwnerContactRow): ContactPerson {
  return {
    id: row.id,
    name: row.name,
    designation: row.designation,
    mobile: row.mobile,
    email: row.email,
    isPrimary: row.isPrimary,
  };
}

/** The owner's ACTIVE people: primary first, then by name. */
export async function loadContactPersons(
  t: TenantTx,
  owner: ContactOwnerRef,
): Promise<ContactPerson[]> {
  const rows = await findOwnerContacts(t, owner);
  return rows.map(toContactPerson);
}

function personValues(line: ContactPersonLine, owner: ContactOwnerRef): ContactPersonValues {
  return {
    name: line.name,
    designation: line.designation,
    mobile: line.mobile,
    email: line.email,
    isPrimary: owner.type !== 'LEAD' && line.isPrimary === true,
  };
}

/** Matches every line to a saved person (by id) or none; unknown ids are field errors. */
function planLines(
  lines: readonly ContactPersonLine[],
  owner: ContactOwnerRef,
  known: ReadonlyMap<string, OwnerContactRow>,
): PlannedLine[] {
  const issues: FieldIssue[] = [];
  const plans = lines.map((line, index): PlannedLine => {
    const saved = line.id === null ? null : (known.get(line.id) ?? null);
    if (line.id !== null && saved === null) {
      issues.push({
        path: `contactPersons.${String(index)}.name`,
        code: 'reference_not_found',
        message: PERSON_NOT_FOUND,
      });
    }
    return { saved, values: personValues(line, owner) };
  });
  if (issues.length > 0) throw fieldErrors(issues);
  return plans;
}

async function deactivatePerson(
  t: TenantTx,
  scope: RequestScope,
  person: OwnerContactRow,
): Promise<void> {
  await updateContact(t, person.id, { isActive: false, isPrimary: false }, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'crm.contact.deactivate',
    entityType: ENTITY,
    entityId: person.id,
    changes: {
      isActive: { from: true, to: false },
      ...(person.isPrimary ? { isPrimary: { from: true, to: false } } : {}),
    },
  });
}

/** Inserts or updates one line (a moved person also changes owner). True when it wrote. */
async function savePlannedLine(
  t: TenantTx,
  scope: RequestScope,
  owner: ContactOwnerRef,
  plan: PlannedLine,
): Promise<boolean> {
  const values: ContactValues = { ...ownerColumns(owner), ...plan.values };
  if (plan.saved === null) {
    const id = await insertContact(t, values, scope.userId);
    await writeAudit(t.tx, scope, {
      action: 'crm.contact.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(values),
    });
    return true;
  }
  const changes = changedFields(plan.saved, values);
  if (!changes) return false;
  await updateContact(t, plan.saved.id, values, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'crm.contact.update',
    entityType: ENTITY,
    entityId: plan.saved.id,
    changes,
  });
  return true;
}

/** The owner's active people and, on conversion, the lead's (both locked), by id. */
async function knownPeople(
  t: TenantTx,
  owner: ContactOwnerRef,
  options: SyncContactPersonsOptions,
): Promise<{ own: OwnerContactRow[]; known: Map<string, OwnerContactRow> }> {
  const own = await findOwnerContacts(t, owner, { forUpdate: true });
  const adoptable =
    options.adoptFromLeadId === undefined
      ? []
      : await findOwnerContacts(
          t,
          { type: 'LEAD', id: options.adoptFromLeadId },
          { forUpdate: true },
        );
  return { own, known: new Map([...own, ...adoptable].map((row) => [row.id, row])) };
}

/**
 * Saves the owner's FULL list of contact persons (rules in the header). Returns true when any
 * person was added, changed, moved or deactivated.
 */
export async function syncContactPersons(
  t: TenantTx,
  scope: RequestScope,
  owner: ContactOwnerRef,
  lines: readonly ContactPersonLine[],
  options: SyncContactPersonsOptions = {},
): Promise<boolean> {
  // Lock order is always owner → its contacts (as on CRM → Contact Persons), never a cycle.
  await lockContactOwner(t, owner);
  const { own, known } = await knownPeople(t, owner, options);
  const plans = planLines(lines, owner, known);
  const listed = new Set(plans.flatMap((plan) => (plan.saved === null ? [] : [plan.saved.id])));
  let changed = false;
  for (const person of own) {
    if (listed.has(person.id)) continue;
    await deactivatePerson(t, scope, person);
    changed = true;
  }
  // People that are not (or stop being) primary first; the one new primary last.
  const ordered = [
    ...plans.filter((plan) => !plan.values.isPrimary),
    ...plans.filter((plan) => plan.values.isPrimary),
  ];
  for (const plan of ordered) {
    if (await savePlannedLine(t, scope, owner, plan)) changed = true;
  }
  return changed;
}

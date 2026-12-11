/**
 * The parties of a business document and the company's own state, which together decide the GST
 * split (`taxModeFor`):
 * - purchase documents: the supplier and its state;
 * - sales documents: the customer and its BILLING state (owner decision 2026-12-11).
 *
 * Read-only, scoped to `t.companyId` (RLS is the second net). Each party comes with the
 * active-reference check of the document's party field, built from the already-loaded row so the
 * check costs no extra query.
 */
import { and, eq } from 'drizzle-orm';
import { companies, customers, suppliers } from '../../db/schema/index.js';
import type { ReferenceCheck } from '../../core/masters/active-reference.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';

/** A supplier or customer as a document needs it; `stateCode` decides the GST split. */
export interface DocumentParty {
  id: string;
  code: string;
  name: string;
  stateCode: string;
  isActive: boolean;
}

export type SupplierParty = DocumentParty;
export type CustomerParty = DocumentParty;

/** A supplier of the company (whatever its status), or null. */
export async function findSupplierParty(t: TenantTx, id: string): Promise<SupplierParty | null> {
  const [row] = await t.tx
    .select({
      id: suppliers.id,
      code: suppliers.code,
      name: suppliers.name,
      stateCode: suppliers.stateCode,
      isActive: suppliers.isActive,
    })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, id)));
  return row ?? null;
}

/** A customer of the company (whatever its status), with its BILLING state; or null. */
export async function findCustomerParty(t: TenantTx, id: string): Promise<CustomerParty | null> {
  const [row] = await t.tx
    .select({
      id: customers.id,
      code: customers.code,
      name: customers.name,
      stateCode: customers.billingStateCode,
      isActive: customers.isActive,
    })
    .from(customers)
    .where(and(eq(customers.companyId, t.companyId), eq(customers.id, id)));
  return row ?? null;
}

function partyCheck(
  path: string,
  label: string,
  party: DocumentParty | null,
  partyId: string,
  savedId: string | undefined,
): ReferenceCheck {
  return {
    path,
    label,
    id: partyId,
    savedId,
    load: () => Promise.resolve(party ? { isActive: party.isActive, display: party.code } : null),
  };
}

/**
 * The active-reference check of a document's `supplierId` (new selection must be an active
 * supplier of the company; the one already saved on the draft stays allowed).
 */
export function supplierCheck(
  supplier: SupplierParty | null,
  supplierId: string,
  savedId: string | undefined,
): ReferenceCheck {
  return partyCheck('supplierId', 'Supplier', supplier, supplierId, savedId);
}

/** The same check for a sales document's `customerId`. */
export function customerCheck(
  customer: CustomerParty | null,
  customerId: string,
  savedId: string | undefined,
): ReferenceCheck {
  return partyCheck('customerId', 'Customer', customer, customerId, savedId);
}

/** The company's GST state code (null when Company settings has none yet → IGST). */
export async function companyStateCode(t: TenantTx): Promise<string | null> {
  const [row] = await t.tx
    .select({ stateCode: companies.stateCode })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  return row?.stateCode ?? null;
}

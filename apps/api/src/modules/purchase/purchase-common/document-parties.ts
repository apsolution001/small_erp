/**
 * The parties of a purchase document: the supplier (with its state, which decides the GST split)
 * and the company's own state. Read-only, scoped to `t.companyId` (RLS is the second net).
 */
import { and, eq } from 'drizzle-orm';
import { companies, suppliers } from '../../../db/schema/index.js';
import type { ReferenceCheck } from '../../../core/masters/active-reference.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface SupplierParty {
  id: string;
  code: string;
  name: string;
  stateCode: string;
  isActive: boolean;
}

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

/**
 * The active-reference check of a document's `supplierId` (new selection must be an active
 * supplier of the company; the one already saved on the draft stays allowed). `supplier` is the
 * already-loaded row, so the check costs no extra query.
 */
export function supplierCheck(
  supplier: SupplierParty | null,
  supplierId: string,
  savedId: string | undefined,
): ReferenceCheck {
  return {
    path: 'supplierId',
    label: 'Supplier',
    id: supplierId,
    savedId,
    load: () =>
      Promise.resolve(supplier ? { isActive: supplier.isActive, display: supplier.code } : null),
  };
}

/** The company's GST state code (null when Company settings has none yet → IGST). */
export async function companyStateCode(t: TenantTx): Promise<string | null> {
  const [row] = await t.tx
    .select({ stateCode: companies.stateCode })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  return row?.stateCode ?? null;
}

/**
 * The extra data a printed purchase order needs beyond `findPurchaseOrder` / its lines: the
 * supplier's address block. Read-only; every query takes a `TenantTx` and filters by
 * `t.companyId` (RLS is the second net). Item HSN codes: `documents/document-print.repo.ts`.
 */
import { and, eq } from 'drizzle-orm';
import type { PrintParty } from '../../../core/pdf/printable-document.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { suppliers } from '../../../db/schema/index.js';

export type SupplierPrintDetails = Omit<PrintParty, 'heading' | 'name' | 'code'>;

/** The supplier's address and contact, or null when it is not the company's supplier. */
export async function findSupplierPrintDetails(
  t: TenantTx,
  supplierId: string,
): Promise<SupplierPrintDetails | null> {
  const [row] = await t.tx
    .select({
      gstin: suppliers.gstin,
      address: suppliers.address,
      city: suppliers.city,
      stateCode: suppliers.stateCode,
      pincode: suppliers.pincode,
      phone: suppliers.mobile,
      email: suppliers.email,
    })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, supplierId)));
  return row ?? null;
}

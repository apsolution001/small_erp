/**
 * The extra data a printed purchase order needs beyond `findPurchaseOrder` / its lines: the
 * supplier's address block and each item's HSN code. Read-only; every query takes a `TenantTx`
 * and filters by `t.companyId` (RLS is the second net).
 *
 * HSN is read from the item master at print time (the PO line does not store it), so a PO
 * printed after the item's HSN changed shows the new code.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { PrintParty } from '../../../core/pdf/printable-document.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, suppliers } from '../../../db/schema/index.js';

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

/** HSN code per item id (items of the company only; no HSN → null). */
export async function findItemHsnCodes(
  t: TenantTx,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return new Map();
  const rows = await t.tx
    .select({ id: items.id, hsnCode: items.hsnCode })
    .from(items)
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, unique)));
  return new Map(rows.map((row) => [row.id, row.hsnCode]));
}

/**
 * The customer's party blocks on a printed sales document: "Bill to" (billing address) and, when
 * the customer ships somewhere else, "Ship to". Read-only; the query filters by `t.companyId`
 * (RLS is the second net).
 */
import { and, eq } from 'drizzle-orm';
import type { PrintParty } from '../../../core/pdf/printable-document.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { customers } from '../../../db/schema/index.js';

/** Bill to (+ Ship to when different), or null when it is not the company's customer. */
export async function findCustomerPrintParties(
  t: TenantTx,
  customerId: string,
): Promise<PrintParty[] | null> {
  const [row] = await t.tx
    .select({
      code: customers.code,
      name: customers.name,
      gstin: customers.gstin,
      phone: customers.mobile,
      email: customers.email,
      billingAddress: customers.billingAddress,
      billingCity: customers.billingCity,
      billingStateCode: customers.billingStateCode,
      billingPincode: customers.billingPincode,
      shippingSameAsBilling: customers.shippingSameAsBilling,
      shippingAddress: customers.shippingAddress,
      shippingCity: customers.shippingCity,
      shippingStateCode: customers.shippingStateCode,
      shippingPincode: customers.shippingPincode,
    })
    .from(customers)
    .where(and(eq(customers.companyId, t.companyId), eq(customers.id, customerId)));
  if (!row) return null;
  const party = { name: row.name, code: row.code, phone: row.phone, email: row.email };
  const billTo: PrintParty = {
    heading: 'Bill to',
    ...party,
    gstin: row.gstin,
    address: row.billingAddress,
    city: row.billingCity,
    stateCode: row.billingStateCode,
    pincode: row.billingPincode,
  };
  if (row.shippingSameAsBilling) return [billTo];
  return [
    billTo,
    {
      heading: 'Ship to',
      ...party,
      gstin: null,
      address: row.shippingAddress,
      city: row.shippingCity,
      stateCode: row.shippingStateCode,
      pincode: row.shippingPincode,
    },
  ];
}

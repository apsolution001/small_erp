/**
 * The two sides of a subscription GST invoice (owner 2026-12-29: GST on every subscription
 * payment), read in ONE place so the quote, the online checkout, the recorded payment and its PDF
 * agree on who sells, who buys and therefore which GST applies.
 *
 * - Seller: the one `platform_billing_settings` row, saved by the Cipherverse team. No row = no
 *   subscription payment can be priced or recorded, because the GST depends on the seller's state.
 * - Customer: the billing details the organization saved at checkout, else its company settings. Its
 *   state may be unknown (null); the GST rule then counts it as the seller's own state.
 *
 * Both are copied onto the payment (`invoice_parties`), so an invoice never changes afterwards.
 * Runs on the API's own connection or a platform transaction: the tenant role cannot read the
 * seller's row. `companyId` comes from the session, a platform route or our own stored row.
 */
import { paiseToMoney, toPaise } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import {
  BILLING_SETTINGS_ROW_ID,
  companies,
  companyBillingDetails,
  platformBillingSettings,
  type InvoiceParty,
  type PlatformBillingSettingsRow,
} from '../../db/schema/index.js';
import { AppError } from '../http/app-error.js';

type Queryable = Db | Tx;

/** The seller's saved GST details; null while the team has not saved them. */
export async function loadSellerSettings(q: Queryable): Promise<PlatformBillingSettingsRow | null> {
  const [row] = await q
    .select()
    .from(platformBillingSettings)
    .where(eq(platformBillingSettings.id, BILLING_SETTINGS_ROW_ID));
  return row ?? null;
}

/** Who the organization's GST invoice is made out to. 404 for an unknown organization. */
export async function loadInvoiceCustomer(q: Queryable, companyId: string): Promise<InvoiceParty> {
  const [saved] = await q
    .select({
      name: companyBillingDetails.name,
      gstin: companyBillingDetails.gstin,
      address: companyBillingDetails.address,
      city: companyBillingDetails.city,
      stateCode: companyBillingDetails.stateCode,
      pincode: companyBillingDetails.pincode,
      email: companyBillingDetails.email,
    })
    .from(companyBillingDetails)
    .where(eq(companyBillingDetails.companyId, companyId));
  if (saved) return saved;

  const [company] = await q
    .select({
      name: companies.name,
      gstin: companies.gstin,
      address: companies.address,
      city: companies.city,
      stateCode: companies.stateCode,
      pincode: companies.pincode,
      email: companies.email,
    })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!company) throw new AppError('not_found', 'This organization was not found.');
  return company;
}

/**
 * The GST inside a stored payment (`amount` − taxable value; the table's CHECK keeps the split adding
 * up to the amount); null for a payment from before GST.
 */
export function storedGstAmount(payment: {
  amount: string;
  taxableAmount: string | null;
}): string | null {
  return payment.taxableAmount === null
    ? null
    : paiseToMoney(toPaise(payment.amount) - toPaise(payment.taxableAmount));
}

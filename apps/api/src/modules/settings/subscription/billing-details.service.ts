/**
 * The "Choose a plan" screen's data and the saved billing details (who the GST invoice is made out
 * to). Billing tables are written on the API's own connection; the transaction then enters the
 * tenant for the audit row, because `audit_log` forces Row-Level Security on everyone.
 */
import type { BillingDetails, BillingDetailsValues, CheckoutOptions } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { listOpenSubscriptions, shownAutoRenewal } from '../../../core/billing/auto-renewal.js';
import { countActiveUsers } from '../../../core/billing/company-subscription.js';
import { loadInvoiceCustomer, loadSellerSettings } from '../../../core/billing/invoice-parties.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import type { CheckoutContext } from './checkout-context.js';
import { findBillingDetails, upsertBillingDetails } from './checkout.repo.js';

export async function getCheckoutOptions(ctx: CheckoutContext): Promise<CheckoutOptions> {
  const { companyId } = ctx.scope;
  const [seller, saved, customer, seatsUsed, open] = await Promise.all([
    loadSellerSettings(ctx.db),
    findBillingDetails(ctx.db, companyId),
    loadInvoiceCustomer(ctx.db, companyId),
    countActiveUsers(ctx.db, companyId),
    listOpenSubscriptions(ctx.db, companyId),
  ]);
  const { name, email, gstin, address, city, stateCode, pincode } = customer;
  const billingDetails: BillingDetails = { name, email, gstin, address, city, stateCode, pincode };
  return {
    paymentsEnabled: ctx.razorpay !== null && seller !== null,
    billingDetails,
    billingDetailsSaved: saved !== undefined,
    seatsUsed,
    autoRenewal: shownAutoRenewal(open),
  };
}

/** Saves the billing details; nothing changed = no write and no audit row. */
export async function saveBillingDetails(
  ctx: CheckoutContext,
  details: BillingDetailsValues,
): Promise<CheckoutOptions> {
  const { companyId, userId } = ctx.scope;
  await ctx.db.transaction(async (tx) => {
    const before = await findBillingDetails(tx, companyId, { forUpdate: true });
    const changes = before ? changedFields(before, details) : createdFields(details);
    if (!changes) return;
    await upsertBillingDetails(tx, companyId, userId, details);
    await enterTenant(tx, companyId);
    await writeAudit(tx, ctx.scope, {
      action: 'settings.subscription.billing_details.update',
      entityType: 'company',
      entityId: companyId,
      changes,
    });
  });
  return getCheckoutOptions(ctx);
}

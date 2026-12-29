/**
 * The "Choose a plan" screen's data and the saved billing details (who the GST invoice is made out
 * to). Billing tables are written on the API's own connection; the transaction then enters the
 * tenant for the audit row, because `audit_log` forces Row-Level Security on everyone.
 */
import {
  billingIntervalSchema,
  gatewaySubscriptionStatusSchema,
  type AutoRenewal,
  type BillingDetails,
  type BillingDetailsValues,
  type CheckoutOptions,
} from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { countActiveUsers } from '../../../core/billing/company-subscription.js';
import { loadInvoiceCustomer, loadSellerSettings } from '../../../core/billing/invoice-parties.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import type { GatewaySubscriptionRow } from '../../../db/schema/index.js';
import type { CheckoutContext } from './checkout-context.js';
import {
  findBillingDetails,
  listOpenSubscriptions,
  upsertBillingDetails,
} from './checkout.repo.js';

function toAutoRenewal(row: GatewaySubscriptionRow): AutoRenewal {
  return {
    status: gatewaySubscriptionStatusSchema.parse(row.status),
    interval: billingIntervalSchema.parse(row.interval),
    seats: row.seats,
    totalAmount: row.totalAmount,
    startsOn: row.startsOn,
  };
}

/** The live auto-renewal, else the last failed one. A checkout nobody paid is not shown. */
function shownAutoRenewal(open: readonly GatewaySubscriptionRow[]): AutoRenewal | null {
  const started = open.filter((row) => row.status !== 'CREATED');
  const row = started.find((candidate) => candidate.status !== 'HALTED') ?? started[0];
  return row ? toAutoRenewal(row) : null;
}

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

/**
 * The organization's own subscription payments (Settings → Subscription, read-only).
 *
 * - `subscription_payments` is behind RLS: the tenant role may only SELECT its own company's rows
 *   and may never write them (migration 0035). Queries ALSO filter by `t.companyId` (the session's
 *   company), never by an id from the request (multi-tenant-rules skill).
 * - Only the columns the organization may see are read: the team's reference, note, cancel reason
 *   and the platform user ids are never selected, so they cannot leak through a later mapping
 *   change.
 */
import {
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_STATUSES,
  type OrganizationSubscriptionPayment,
  type SubscriptionPaymentKind,
  type SubscriptionPaymentMode,
  type SubscriptionPaymentStatus,
} from '@erp/shared';
import { desc, eq } from 'drizzle-orm';
import { storedGstAmount } from '../../../core/billing/invoice-parties.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { subscriptionPayments } from '../../../db/schema/index.js';

/**
 * Narrows a stored code to its contract enum. The table's CHECK constraints allow only these
 * values, so a miss is a data-integrity fault (a logged 500), never a user-facing message.
 */
function codeOf<K extends string>(
  map: Readonly<Record<K, string>>,
  value: string,
  column: string,
): K {
  if (Object.hasOwn(map, value)) return value as K;
  throw new Error(`subscription_payments.${column} has an unknown value: ${value}`);
}

/** Every payment of the session's company, newest first (received date, then entry time). */
export async function listCompanyPayments(t: TenantTx): Promise<OrganizationSubscriptionPayment[]> {
  const rows = await t.tx
    .select({
      id: subscriptionPayments.id,
      number: subscriptionPayments.number,
      kind: subscriptionPayments.kind,
      receivedOn: subscriptionPayments.receivedOn,
      periodFrom: subscriptionPayments.periodFrom,
      periodTo: subscriptionPayments.periodTo,
      seats: subscriptionPayments.seats,
      amount: subscriptionPayments.amount,
      taxableAmount: subscriptionPayments.taxableAmount,
      mode: subscriptionPayments.mode,
      status: subscriptionPayments.status,
    })
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.companyId, t.companyId))
    // Served by subscription_payments_company_idx (company_id, received_on desc).
    .orderBy(desc(subscriptionPayments.receivedOn), desc(subscriptionPayments.createdAt));
  return rows.map((row) => ({
    ...row,
    gstAmount: storedGstAmount(row),
    kind: codeOf<SubscriptionPaymentKind>(SUBSCRIPTION_PAYMENT_KINDS, row.kind, 'kind'),
    mode: codeOf<SubscriptionPaymentMode>(SUBSCRIPTION_PAYMENT_MODES, row.mode, 'mode'),
    status: codeOf<SubscriptionPaymentStatus>(SUBSCRIPTION_PAYMENT_STATUSES, row.status, 'status'),
  }));
}

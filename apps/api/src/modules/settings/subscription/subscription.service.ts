/**
 * Settings → Subscription (read-only, owner decisions 2026-12-15): the organization's plan, status,
 * seats used / paid, paid until, and its payment history. The company is ALWAYS the session's
 * company; there is no id in the request. Nothing here writes (the tenant role has SELECT only on
 * the billing tables, migration 0035); choosing a plan and paying online is checkout.service.ts.
 * There is no setup fee anywhere (owner 2026-12-15).
 */
import type { SubscriptionOverview } from '@erp/shared';
import {
  countActiveUsers,
  loadSubscriptionState,
  toCompanySubscription,
} from '../../../core/billing/company-subscription.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { listCompanyPayments } from './subscription.repo.js';

/** The summary and payments, read in ONE tenant transaction (one consistent snapshot per statement). */
export function getSubscriptionOverview(
  ctx: ServiceContext,
  now: Date = new Date(),
): Promise<SubscriptionOverview> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const state = await loadSubscriptionState(t.tx, t.companyId, now);
    const seatsUsed = await countActiveUsers(t.tx, t.companyId);
    const payments = await listCompanyPayments(t);
    return { subscription: toCompanySubscription(state, seatsUsed), payments };
  });
}

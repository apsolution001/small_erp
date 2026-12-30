/**
 * Master admin organization flows: list, detail (details, subscription, users, record counts,
 * recent payments), suspend / unsuspend, seat changes without a payment, and extending a trial or
 * free period. Creating an organization: organization-create.service.ts.
 *
 * Reads combine the owner connection (companies, subscriptions, payments) with ONE read-only tenant
 * transaction per page or organization for what sits behind FORCE RLS (roles, last logins, record
 * counts; platform-common/tenant-reads.ts). Writes are one platform transaction each: lock the
 * subscription row, change it, write the platform audit row.
 *
 * Suspension only flips the stored flag: the organization app enforces it on login and on every
 * request (core/auth, core/permissions), so existing sessions stop working at once. The Razorpay
 * auto-renewal is ended first (organization-auto-renewal.ts), outside the transaction.
 */
import {
  ORGANIZATION_DETAIL_PAYMENTS,
  type CompanySubscription,
  type OrganizationDetail,
  type OrganizationListResponse,
  type organizationListQuerySchema,
} from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import {
  assertNoLiveAutoRenewal,
  listOpenSubscriptions,
  shownAutoRenewal,
} from '../../../core/billing/auto-renewal.js';
import {
  countActiveUsers,
  loadSubscriptionState,
  subscriptionStateOf,
  toCompanySubscription,
  type SubscriptionState,
} from '../../../core/billing/company-subscription.js';
import { AppError } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { RazorpayClient } from '../../../core/razorpay/razorpay-client.js';
import type { Tx } from '../../../db/client.js';
import { companySubscriptions } from '../../../db/schema/index.js';
import { findUsage, usageSince } from '../platform-common/organization-health-sql.js';
import { isoOrNull, lastLoginByUser, latestLogins } from '../platform-common/last-login.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import { onlineByOrganization } from '../sessions/sessions.repo.js';
import { statusDayOf } from '../platform-common/subscription-status-sql.js';
import { readTenant } from '../platform-common/tenant-reads.js';
import {
  loadBillingSnapshot,
  ORGANIZATION_NOT_FOUND,
  updateBillingFacts,
} from '../platform-common/billing-snapshot.js';
import { planSeatChange } from '../platform-common/payment-plan.js';
import { findRecentPayments } from '../platform-common/payment-rows.js';
import {
  assertNothingStartedMeanwhile,
  endAutoRenewalsForSuspension,
} from './organization-auto-renewal.js';
import { planExtension } from './organization-extend.js';
import { countRecords, findOrganizationUsers } from './organization-tenant.repo.js';
import { findOrganization, listOrganizations } from './organizations.repo.js';

type ListQuery = z.output<typeof organizationListQuerySchema>;

export async function listOrganizationsPage(
  ctx: PlatformServiceContext,
  query: ListQuery,
): Promise<OrganizationListResponse> {
  const { rows, total } = await listOrganizations(
    ctx.db,
    query,
    statusDayOf(ctx.today),
    ctx.today.slice(0, 7),
    ctx.now,
  );
  const ids = rows.map((row) => row.id);
  const logins = await latestLogins(ctx.db, ids);
  const online = await onlineByOrganization(ctx.db, ids, ctx.now);
  return {
    items: rows.map((row) => {
      const state = subscriptionStateOf(row.facts, ctx.now);
      return {
        id: row.id,
        name: row.name,
        createdAt: row.createdAt.toISOString(),
        status: state.status,
        seats: row.facts.seats,
        activeUsers: row.activeUsers,
        totalUsers: row.totalUsers,
        usersOnline: online.get(row.id) ?? 0,
        emailsThisMonth: row.emailsThisMonth,
        trialKind: state.trialKind,
        trialEndsOn: row.facts.trialEndsOn,
        paidUntil: row.facts.paidUntil,
        lastLoginAt: isoOrNull(logins.get(row.id)),
        health: row.health,
        lastUsedAt: isoOrNull(row.lastUsedAt),
      };
    }),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function getOrganizationDetail(
  ctx: PlatformServiceContext,
  id: string,
): Promise<OrganizationDetail> {
  const organization = await findOrganization(ctx.db, id);
  if (!organization) throw new AppError('not_found', ORGANIZATION_NOT_FOUND);
  const state = await loadSubscriptionState(ctx.db, id, ctx.now);
  const payments = await findRecentPayments(ctx.db, id, ORGANIZATION_DETAIL_PAYMENTS);
  const openRenewals = await listOpenSubscriptions(ctx.db, id);
  const usage = await findUsage(ctx.db, id, statusDayOf(ctx.today), ctx.now);
  const inside = await readTenant(ctx.db, id, async (t) => {
    const users = await findOrganizationUsers(t);
    const logins = await lastLoginByUser(
      t,
      users.map((u) => u.id),
    );
    return { users, logins, recordCounts: await countRecords(t, usageSince(ctx.now)) };
  });
  const seatsUsed = inside.users.filter((u) => u.isActive).length;
  return {
    organization: { ...organization, createdAt: organization.createdAt.toISOString() },
    subscription: toCompanySubscription(state, seatsUsed),
    autoRenewal: shownAutoRenewal(openRenewals),
    users: inside.users.map((u) => ({ ...u, lastLoginAt: isoOrNull(inside.logins.get(u.id)) })),
    recordCounts: inside.recordCounts,
    usage: { ...usage, lastUsedAt: isoOrNull(usage.lastUsedAt) },
    payments,
  };
}

/** The subscription answer after a write, read in the same transaction. */
async function subscriptionAfter(
  tx: Tx,
  ctx: PlatformServiceContext,
  id: string,
): Promise<CompanySubscription> {
  const state = await loadSubscriptionState(tx, id, ctx.now);
  return toCompanySubscription(state, await countActiveUsers(tx, id));
}

function assertNotSuspended(state: SubscriptionState): void {
  if (state.facts.suspendedAt !== null) {
    throw new AppError('not_allowed', 'This organization is already suspended.');
  }
}

/**
 * Ends the auto-renewal at Razorpay, then suspends. When Razorpay can't be reached nothing is
 * suspended. The call is outside the transaction, so the lock is not held while Razorpay answers.
 */
export async function suspendOrganization(
  ctx: PlatformServiceContext,
  razorpay: RazorpayClient | null,
  id: string,
  reason: string,
): Promise<CompanySubscription> {
  assertNotSuspended((await loadBillingSnapshot(ctx.db, ctx.now, id, false)).state);
  await endAutoRenewalsForSuspension(ctx, razorpay, id);
  return ctx.db.transaction(async (tx) => {
    const { state } = await loadBillingSnapshot(tx, ctx.now, id, true);
    assertNotSuspended(state);
    await assertNothingStartedMeanwhile(tx, razorpay, id);
    await tx
      .update(companySubscriptions)
      .set({ suspendedAt: ctx.now, suspendedReason: reason, suspendedBy: ctx.platformUserId })
      .where(eq(companySubscriptions.companyId, id));
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.organization.suspend',
      companyId: id,
      entityType: 'company',
      entityId: id,
      changes: { reason: { to: reason }, status: { from: state.status, to: 'suspended' } },
    });
    return subscriptionAfter(tx, ctx, id);
  });
}

export function unsuspendOrganization(
  ctx: PlatformServiceContext,
  id: string,
): Promise<CompanySubscription> {
  return ctx.db.transaction(async (tx) => {
    const { state } = await loadBillingSnapshot(tx, ctx.now, id, true);
    if (state.facts.suspendedAt === null) {
      throw new AppError('not_allowed', 'This organization is not suspended.');
    }
    await tx
      .update(companySubscriptions)
      .set({ suspendedAt: null, suspendedReason: null, suspendedBy: null })
      .where(eq(companySubscriptions.companyId, id));
    const after = await subscriptionAfter(tx, ctx, id);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.organization.unsuspend',
      companyId: id,
      entityType: 'company',
      entityId: id,
      changes: {
        suspendedReason: { from: state.facts.suspendedReason, to: null },
        status: { from: 'suspended', to: after.status },
      },
    });
    return after;
  });
}

/**
 * Seats without a payment (payment-plan.ts `planSeatChange`): any number during a FREE period,
 * otherwise only more users at the same monthly price (4 → 5) during a paid period. Refused while
 * a Razorpay auto-renewal is live, the free change too: it charges for the old number of users.
 */
export function changeSeats(
  ctx: PlatformServiceContext,
  id: string,
  seats: number,
): Promise<CompanySubscription> {
  return ctx.db.transaction(async (tx) => {
    const snapshot = await loadBillingSnapshot(tx, ctx.now, id, true);
    await assertNoLiveAutoRenewal(tx, id);
    const after = planSeatChange({
      facts: snapshot.facts,
      posted: snapshot.posted,
      today: ctx.today,
      seats,
      inFreePeriod: snapshot.state.status === 'free',
    });
    await updateBillingFacts(tx, id, after);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.organization.seats',
      companyId: id,
      entityType: 'company',
      entityId: id,
      changes: { seats: { from: snapshot.facts.seats, to: after.seats } },
    });
    return subscriptionAfter(tx, ctx, id);
  });
}

/**
 * Moves the last day of a sign-up trial or FREE period to `until` (organization-extend.ts): while it
 * runs, or after it ended for an organization that never paid. The reason goes in the platform
 * audit row `platform.organization.extend`, with the status before and after (an expired
 * organization gets full access again).
 */
export function extendPeriod(
  ctx: PlatformServiceContext,
  id: string,
  input: { until: string; reason: string },
): Promise<CompanySubscription> {
  return ctx.db.transaction(async (tx) => {
    const { state } = await loadBillingSnapshot(tx, ctx.now, id, true);
    const { trialKind } = state;
    const extension = planExtension({
      status: state.status,
      trialKind,
      trialEndsOn: state.facts.trialEndsOn,
      paidUntil: state.facts.paidUntil,
      today: ctx.today,
      until: input.until,
    });
    await tx
      .update(companySubscriptions)
      .set({ trialEndsOn: extension.to })
      .where(eq(companySubscriptions.companyId, id));
    const after = await subscriptionAfter(tx, ctx, id);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.organization.extend',
      companyId: id,
      entityType: 'company',
      entityId: id,
      changes: {
        trialEndsOn: { from: extension.from, to: extension.to },
        trialKind: { to: trialKind },
        status: { from: state.status, to: after.status },
        reason: { to: input.reason },
      },
    });
    return after;
  });
}

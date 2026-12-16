/**
 * "Create organization" from the Cipherverse panel (owner 2026-12-16): for a free test or an early
 * customer, the team creates the organization with a FREE period ("free until" + seats) and NO
 * payment or receipt.
 *
 * - The organization is set up by THE same code path as the public sign-up
 *   (core/auth/organization-setup.ts): company, default roles and permissions, document prefixes,
 *   first user = Admin. Only the subscription row differs: `insertFreeSubscription`
 *   (core/billing/company-subscription.ts) instead of the 14-day trial.
 * - The Admin gets a strong temporary password generated here (`generateTemporaryPassword`, the
 *   one the admin:reset-password and platform:create-user scripts use), stored only as a hash,
 *   with `must_change_password` set: at the first login they can only change it (core/auth
 *   guard). The plain password is returned ONCE in the answer; it is never stored, logged or put in
 *   an audit row.
 * - ONE transaction: the company, its free subscription, the platform audit row
 *   `platform.organization.create` (before the tenant switch: the tenant role cannot write platform
 *   tables), then roles, prefixes and the Admin. Any failure rolls all of it back.
 * - A taken email is the sign-up's own 409 `email_taken` under the email field (the unique key
 *   decides, so two creations for one email at the same moment cannot both win).
 */
import type { OrganizationCreateResult, OrganizationCreateValues } from '@erp/shared';
import {
  countActiveUsers,
  insertFreeSubscription,
  loadSubscriptionState,
  toCompanySubscription,
} from '../../../core/billing/company-subscription.js';
import {
  createOrganization,
  emailTakenError,
  isEmailTaken,
} from '../../../core/auth/organization-setup.js';
import { generateTemporaryPassword, hashPassword } from '../../../core/auth/password.js';
import { fieldErrors } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';

export interface CreateOrganizationOptions {
  /** Tests pass a known password; production always uses `generateTemporaryPassword`. */
  generatePassword?: () => string;
}

export async function createFreeOrganization(
  ctx: PlatformServiceContext,
  input: OrganizationCreateValues,
  options: CreateOrganizationOptions = {},
): Promise<OrganizationCreateResult> {
  if (input.freeUntil <= ctx.today) {
    throw fieldErrors([{ path: 'freeUntil', message: `Choose a day after today (${ctx.today}).` }]);
  }
  const temporaryPassword = (options.generatePassword ?? generateTemporaryPassword)();
  const passwordHash = await hashPassword(temporaryPassword);

  try {
    return await ctx.db.transaction(async (tx) => {
      const created = await createOrganization(tx, {
        companyName: input.companyName,
        admin: {
          name: input.name,
          email: input.email,
          mobile: input.mobile,
          passwordHash,
          mustChangePassword: true,
        },
        beforeTenant: async (companyId) => {
          await insertFreeSubscription(tx, companyId, input.freeUntil, input.seats);
          await writePlatformAudit(tx, ctx.actor, {
            action: 'platform.organization.create',
            companyId,
            entityType: 'company',
            entityId: companyId,
            changes: {
              companyName: { to: input.companyName },
              adminEmail: { to: input.email },
              freeUntil: { to: input.freeUntil },
              seats: { to: input.seats },
            },
          });
        },
      });
      // Now the tenant role, bound to the new company: RLS lets it read its own subscription row.
      const state = await loadSubscriptionState(tx, created.companyId, ctx.now);
      const seatsUsed = await countActiveUsers(tx, created.companyId);
      return {
        organizationId: created.companyId,
        adminUserId: created.adminUserId,
        adminEmail: input.email,
        temporaryPassword,
        subscription: toCompanySubscription(state, seatsUsed),
      };
    });
  } catch (error) {
    if (isEmailTaken(error)) throw emailTakenError();
    throw error;
  }
}

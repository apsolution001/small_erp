/**
 * Creating a new organization: THE one code path behind the public sign-up (`completeSignup`,
 * signup.service.ts) and the Cipherverse team's "Create organization" (owner 2026-12-16,
 * modules/platform/organizations/organization-create.service.ts), so both always set up a company
 * the same way:
 *
 *   1. the company row;
 *   2. `beforeTenant(companyId)`: the owner-only writes, BEFORE the tenant switch. The caller
 *      creates the subscription row here (sign-up: the 14-day trial; the team: a free period), and
 *      the team also writes its platform audit row (the tenant role may write neither table);
 *   3. from here on the transaction runs as the tenant role, bound to the new company: the default
 *      roles (Admin with every permission, Manager, Staff), the default document number prefixes,
 *      the first user (Admin) with their email + password credential, and the default CRM lead
 *      stages (`DEFAULT_LEAD_STAGES`, written by that first user). The sign-up also gives the
 *      company's profile and its first warehouses; the team's screen gives neither.
 *
 * Runs inside the CALLER's transaction (`tx` from `db.transaction`, never `withTenant`): the caller
 * writes its own audit row after it (sign-up: `auth.signup` in the tenant trail) and maps a taken
 * email with `isEmailTaken` / `emailTakenError`. When this returns, `tx` is still bound to the new
 * company as the tenant role.
 */
import type { Tx } from '../../db/client.js';
import { isUniqueViolation } from '../../db/pg-errors.js';
import { AppError } from '../http/app-error.js';
import { createDefaultRoles } from '../permissions/default-roles.js';
import { enterTenant } from '../tenant/with-tenant.js';
import {
  insertCompany,
  insertDefaultDocumentPrefixes,
  insertDefaultLeadStages,
  insertFirstWarehouses,
  insertUserWithCredential,
  USER_EMAIL_UNIQUE,
  type CompanyProfile,
} from './auth.repo.js';

export interface NewOrganizationAdmin {
  name: string;
  /** Already lower-cased (shared `emailSchema`). */
  email: string;
  mobile: string | null;
  /** Better Auth hash (`hashPassword`); the plain password never reaches this file. */
  passwordHash: string;
  /** True for a temporary password the user must change at the first login. */
  mustChangePassword: boolean;
}

export interface NewOrganization {
  companyName: string;
  /** Business type, state and GSTIN; left empty when not given. */
  profile?: CompanyProfile;
  /** Names of the first warehouses; none when not given. */
  warehouses?: readonly string[];
  admin: NewOrganizationAdmin;
  /** Owner-only writes before the tenant switch: the subscription row (+ a platform audit row). */
  beforeTenant: (companyId: string) => Promise<void>;
}

export interface CreatedOrganization {
  companyId: string;
  adminUserId: string;
}

/** Creates the company, its subscription (via `beforeTenant`), roles, prefixes, Admin and stages. */
export async function createOrganization(
  tx: Tx,
  input: NewOrganization,
): Promise<CreatedOrganization> {
  const companyId = await insertCompany(tx, input.companyName, input.profile);
  await input.beforeTenant(companyId);
  await enterTenant(tx, companyId);
  const adminRoleId = await createDefaultRoles({ tx, companyId });
  await insertDefaultDocumentPrefixes({ tx, companyId });
  const adminUserId = await insertUserWithCredential(tx, {
    companyId,
    roleId: adminRoleId,
    name: input.admin.name,
    email: input.admin.email,
    mobile: input.admin.mobile,
    passwordHash: input.admin.passwordHash,
    mustChangePassword: input.admin.mustChangePassword,
  });
  await insertDefaultLeadStages({ tx, companyId }, adminUserId);
  await insertFirstWarehouses({ tx, companyId }, input.warehouses ?? [], adminUserId);
  return { companyId, adminUserId };
}

/**
 * True when `error` is the user-email unique key: the key decides, so two creations for one email
 * at the same moment cannot both win. Emails are stored lower-case, so case does not matter.
 */
export function isEmailTaken(error: unknown): boolean {
  return isUniqueViolation(error, USER_EMAIL_UNIQUE);
}

/** 409 `email_taken` under the email field: the one answer for a taken email. */
export function emailTakenError(): AppError {
  return new AppError('email_taken', undefined, {
    fields: [{ path: 'email', message: 'An account with this email already exists.' }],
  });
}

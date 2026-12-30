/**
 * Drizzle queries of the login system: companies, users and credentials.
 *
 * Users, companies and credentials are global tables (no RLS): login runs before a company is
 * known. Everything that touches company tables (roles, permissions) runs in a transaction bound
 * to the user's company (`enterTenantOfUser`, core/tenant/with-tenant.ts).
 */
import {
  ALL_PERMISSIONS,
  DEFAULT_LEAD_STAGES,
  DOCUMENT_TYPES,
  type BusinessType,
  type DocumentType,
  type PermissionKey,
} from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import {
  account,
  companies,
  companySubscriptions,
  documentPrefixes,
  leadStages,
  rolePermissions,
  roles,
  user,
  warehouses,
} from '../../db/schema/index.js';
import {
  subscriptionStateOf,
  SubscriptionIntegrityError,
  toCompanySubscription,
} from '../billing/company-subscription.js';
import { CODE_PREFIXES, formatCode } from '../masters/next-code.js';
import { enterTenantOfUser, type TenantTx } from '../tenant/with-tenant.js';
import type { AccessSubject } from './auth-context.js';

/** Better Auth's provider id for email + password accounts. */
export const CREDENTIAL_PROVIDER = 'credential';

/** Postgres constraint behind "this email already has an account". */
export const USER_EMAIL_UNIQUE = 'user_email_unique';

type Queryable = Db | Tx;

const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

/** What the public sign-up asks about the company; the team's "Create organization" does not. */
export interface CompanyProfile {
  businessType: BusinessType;
  stateCode: string;
  gstin: string | null;
}

export async function insertCompany(
  tx: Tx,
  name: string,
  profile?: CompanyProfile,
): Promise<string> {
  const [company] = await tx
    .insert(companies)
    .values({ name, ...profile })
    .returning({ id: companies.id });
  if (!company) throw new Error('Company insert returned no row');
  return company.id;
}

/**
 * One row per document type with its default number prefix (`DOCUMENT_TYPES`, document-numbering
 * skill) for a new company. `t` is the sign-up transaction, already bound to that company
 * (`document_prefixes` is behind RLS).
 */
export async function insertDefaultDocumentPrefixes(t: TenantTx): Promise<void> {
  const types = Object.keys(DOCUMENT_TYPES) as DocumentType[];
  await t.tx.insert(documentPrefixes).values(
    types.map((documentType) => ({
      companyId: t.companyId,
      documentType,
      prefix: DOCUMENT_TYPES[documentType].defaultPrefix,
    })),
  );
}

/**
 * The default CRM pipeline (`DEFAULT_LEAD_STAGES`, owner 2026-12-23) of a new company, numbered
 * 1, 2, 3 … in that order, written by its first user. `t` is the sign-up transaction, already
 * bound to that company (`lead_stages` is behind RLS).
 */
export async function insertDefaultLeadStages(t: TenantTx, userId: string): Promise<void> {
  await t.tx.insert(leadStages).values(
    DEFAULT_LEAD_STAGES.map((stage, index) => ({
      companyId: t.companyId,
      name: stage.name,
      kind: stage.kind,
      sortOrder: index + 1,
      isQuotationStage: stage.isQuotationStage ?? false,
      createdBy: userId,
      updatedBy: userId,
    })),
  );
}

/**
 * The first warehouses of a new company, coded `WH-0001`, `WH-0002` in the given order: the series
 * `nextCode` (core/masters/next-code.ts) continues, so the next one made in the app is `WH-0003`.
 * `t` is the sign-up transaction, already bound to that company (`warehouses` is behind RLS).
 */
export async function insertFirstWarehouses(
  t: TenantTx,
  names: readonly string[],
  userId: string,
): Promise<void> {
  if (names.length === 0) return;
  await t.tx.insert(warehouses).values(
    names.map((name, index) => ({
      companyId: t.companyId,
      code: formatCode(CODE_PREFIXES.warehouse, index),
      name,
      createdBy: userId,
      updatedBy: userId,
    })),
  );
}

export interface NewUser {
  companyId: string;
  roleId: string;
  name: string;
  email: string;
  mobile: string | null;
  passwordHash: string;
  mustChangePassword: boolean;
}

/** Creates a user and their email + password credential. Returns the user id. */
export async function insertUserWithCredential(tx: Tx, input: NewUser): Promise<string> {
  const [created] = await tx
    .insert(user)
    .values({
      name: input.name,
      email: input.email,
      mobile: input.mobile,
      companyId: input.companyId,
      roleId: input.roleId,
      mustChangePassword: input.mustChangePassword,
    })
    .returning({ id: user.id });
  if (!created) throw new Error('User insert returned no row');
  await tx.insert(account).values({
    accountId: created.id,
    providerId: CREDENTIAL_PROVIDER,
    userId: created.id,
    password: input.passwordHash,
  });
  return created.id;
}

export interface LoginCandidate {
  userId: string;
  companyId: string;
  isActive: boolean;
  /** Null when the user has no email + password credential. */
  passwordHash: string | null;
}

export async function findLoginCandidate(
  db: Queryable,
  email: string,
): Promise<LoginCandidate | null> {
  const [found] = await db
    .select({
      userId: user.id,
      companyId: user.companyId,
      isActive: user.isActive,
      passwordHash: account.password,
    })
    .from(user)
    .leftJoin(
      account,
      and(eq(account.userId, user.id), eq(account.providerId, CREDENTIAL_PROVIDER)),
    )
    .where(eq(user.email, email))
    .limit(1);
  return found ?? null;
}

export async function findPasswordHash(db: Queryable, userId: string): Promise<string | null> {
  const [found] = await db
    .select({ hash: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL_PROVIDER)))
    .limit(1);
  return found?.hash ?? null;
}

export async function findUserIdByEmail(
  db: Queryable,
  email: string,
): Promise<{ id: string; companyId: string; isActive: boolean } | null> {
  const [found] = await db
    .select({ id: user.id, companyId: user.companyId, isActive: user.isActive })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  return found ?? null;
}

export type SessionSubject = AccessSubject & { isActive: boolean };

/**
 * Active users of the subject's company (the seats in use), as a correlated subquery of the subject
 * query. The inner table is aliased, so the bare `"user"` reference is the outer row.
 * Uses `user_company_id_idx`.
 */
const seatsUsedOfSubject = sql<number>`(select count(*)::int from ${user} as seat_user where seat_user.company_id = ${user.companyId} and seat_user.is_active)`;

/**
 * The user, company, role, permissions and the company's subscription, as the session needs them.
 * `tx` must already be bound to the user's company (roles and `company_subscriptions` are behind
 * RLS; the tenant role may read its own company's subscription row).
 *
 * The subscription row and the seat count come from the SAME statement as the user (a join and a
 * subquery), so checking the subscription on every request costs no extra round trip and needs no
 * cache: a suspension or expiry applies on the very next request. `now` decides the derived
 * status (trial / active / grace / expired).
 *
 * @throws SubscriptionIntegrityError when the company has no subscription row (a data fault: every
 *   company gets one at sign-up or from the 0035 backfill). Never read as "signed out".
 */
export async function loadSessionSubjectIn(
  tx: Tx,
  userId: string,
  now: Date = new Date(),
): Promise<SessionSubject | null> {
  const [found] = await tx
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      mustChangePassword: user.mustChangePassword,
      isActive: user.isActive,
      companyId: companies.id,
      companyName: companies.name,
      companyLogoUpdatedAt: companies.logoUpdatedAt,
      quotationPostingRequired: companies.quotationPostingRequired,
      salesOrderPostingRequired: companies.salesOrderPostingRequired,
      purchaseOrderPostingRequired: companies.purchaseOrderPostingRequired,
      goodsReceiptPostingRequired: companies.goodsReceiptPostingRequired,
      purchaseBillPostingRequired: companies.purchaseBillPostingRequired,
      purchaseReturnPostingRequired: companies.purchaseReturnPostingRequired,
      lowStockEmailEnabled: companies.lowStockEmailEnabled,
      roleId: roles.id,
      roleName: roles.name,
      roleIsAdmin: roles.isAdmin,
      subscription: companySubscriptions,
      seatsUsed: seatsUsedOfSubject,
    })
    .from(user)
    .innerJoin(companies, eq(companies.id, user.companyId))
    .innerJoin(roles, and(eq(roles.id, user.roleId), eq(roles.companyId, user.companyId)))
    // LEFT join: a missing row is a data fault to report, not a reason to drop the user.
    .leftJoin(companySubscriptions, eq(companySubscriptions.companyId, user.companyId))
    .where(eq(user.id, userId))
    .limit(1);
  if (!found) return null;
  if (!found.subscription) {
    throw new SubscriptionIntegrityError(`Company ${found.companyId} has no subscription row`);
  }
  const subscription = toCompanySubscription(
    subscriptionStateOf(found.subscription, now),
    found.seatsUsed,
  );

  let permissions: ReadonlySet<PermissionKey>;
  if (found.roleIsAdmin) {
    permissions = new Set(ALL_PERMISSIONS);
  } else {
    const rows = await tx
      .select({ permission: rolePermissions.permission })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, found.roleId));
    // A key removed from the registry later is ignored, never sent to the browser.
    permissions = new Set(
      rows
        .map((row) => row.permission)
        .filter((key): key is PermissionKey => KNOWN_PERMISSIONS.has(key)),
    );
  }
  return {
    user: {
      id: found.id,
      name: found.name,
      email: found.email,
      mobile: found.mobile,
      mustChangePassword: found.mustChangePassword,
    },
    company: {
      id: found.companyId,
      name: found.companyName,
      logoUpdatedAt: found.companyLogoUpdatedAt?.toISOString() ?? null,
      salesPosting: {
        quotationPostingRequired: found.quotationPostingRequired,
        salesOrderPostingRequired: found.salesOrderPostingRequired,
      },
      purchasePosting: {
        purchaseOrderPostingRequired: found.purchaseOrderPostingRequired,
        goodsReceiptPostingRequired: found.goodsReceiptPostingRequired,
        purchaseBillPostingRequired: found.purchaseBillPostingRequired,
        purchaseReturnPostingRequired: found.purchaseReturnPostingRequired,
      },
      emailAlerts: { lowStockEmail: found.lowStockEmailEnabled },
    },
    role: { id: found.roleId, name: found.roleName, isAdmin: found.roleIsAdmin },
    permissions,
    subscription,
    isActive: found.isActive,
  };
}

/** `loadSessionSubjectIn` in its own transaction bound to the user's company. */
export function loadSessionSubject(db: Db, userId: string): Promise<SessionSubject | null> {
  return db.transaction(async (tx) => {
    const companyId = await enterTenantOfUser(tx, userId);
    return companyId === null ? null : loadSessionSubjectIn(tx, userId);
  });
}

/**
 * Stores a new password hash and the `must_change_password` flag in one go. Creates the credential
 * row when the user has none (a user created without a password can still be given one).
 */
export async function setPassword(
  tx: Tx,
  userId: string,
  passwordHash: string,
  mustChangePassword: boolean,
): Promise<void> {
  const updated = await tx
    .update(account)
    .set({ password: passwordHash })
    .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL_PROVIDER)))
    .returning({ id: account.id });
  if (updated.length === 0) {
    await tx.insert(account).values({
      accountId: userId,
      providerId: CREDENTIAL_PROVIDER,
      userId,
      password: passwordHash,
    });
  }
  await tx.update(user).set({ mustChangePassword }).where(eq(user.id, userId));
}

/**
 * Drizzle queries of the login system. Users, companies and credentials only; sessions are
 * Better Auth's, except the bulk deletes below (password change and admin reset end sessions).
 *
 * These are the only queries in the app that are not scoped by `company_id`: they run before a
 * company is known (login, sign-up) or by the user id taken from the session.
 */
import { and, eq, ne } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { account, companies, session, user } from '../../db/schema/index.js';
import type { AuthContext } from './auth-context.js';

/** Better Auth's provider id for email + password accounts. */
export const CREDENTIAL_PROVIDER = 'credential';

/** Postgres constraint behind "this email already has an account". */
export const USER_EMAIL_UNIQUE = 'user_email_unique';

type Queryable = Db | Tx;

export interface NewCompanyWithAdmin {
  companyName: string;
  name: string;
  email: string;
  mobile: string | null;
  passwordHash: string;
}

/**
 * Creates the company, its first user and the user's credential. Call inside one transaction:
 * a failure at any step (e.g. the email is taken) leaves nothing behind. Returns the user id.
 */
export async function insertCompanyWithAdmin(tx: Tx, input: NewCompanyWithAdmin): Promise<string> {
  const [company] = await tx
    .insert(companies)
    .values({ name: input.companyName })
    .returning({ id: companies.id });
  if (!company) throw new Error('Company insert returned no row');
  const [created] = await tx
    .insert(user)
    .values({
      name: input.name,
      email: input.email,
      mobile: input.mobile,
      companyId: company.id,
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
  isActive: boolean;
  /** Null when the user has no email + password credential. */
  passwordHash: string | null;
}

export async function findLoginCandidate(
  db: Queryable,
  email: string,
): Promise<LoginCandidate | null> {
  const [found] = await db
    .select({ userId: user.id, isActive: user.isActive, passwordHash: account.password })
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
): Promise<{ id: string; isActive: boolean } | null> {
  const [found] = await db
    .select({ id: user.id, isActive: user.isActive })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  return found ?? null;
}

export type SessionSubject = Pick<AuthContext, 'user' | 'company'> & { isActive: boolean };

/** The user and their company, as the session answer needs them. */
export async function loadSessionSubject(
  db: Queryable,
  userId: string,
): Promise<SessionSubject | null> {
  const [found] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      mustChangePassword: user.mustChangePassword,
      isActive: user.isActive,
      companyId: companies.id,
      companyName: companies.name,
    })
    .from(user)
    .innerJoin(companies, eq(companies.id, user.companyId))
    .where(eq(user.id, userId))
    .limit(1);
  if (!found) return null;
  return {
    user: {
      id: found.id,
      name: found.name,
      email: found.email,
      mobile: found.mobile,
      mustChangePassword: found.mustChangePassword,
    },
    company: { id: found.companyId, name: found.companyName },
    isActive: found.isActive,
  };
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

/** Ends every session of the user, or every session except `keepSessionId`. */
export async function deleteSessionsOfUser(
  tx: Queryable,
  userId: string,
  keepSessionId?: string,
): Promise<void> {
  await tx
    .delete(session)
    .where(
      keepSessionId === undefined
        ? eq(session.userId, userId)
        : and(eq(session.userId, userId), ne(session.id, keepSessionId)),
    );
}

/** True when `error` (or one of its causes) is a unique violation of `constraint`. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let current: unknown = error, depth = 0; current && depth < 5; depth += 1) {
    if (
      typeof current === 'object' &&
      'code' in current &&
      current.code === '23505' &&
      'constraint_name' in current &&
      current.constraint_name === constraint
    ) {
      return true;
    }
    current = typeof current === 'object' && 'cause' in current ? current.cause : undefined;
  }
  return false;
}

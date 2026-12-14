/**
 * My profile (read-only): name, email, mobile, role and company come from the signed-in request's
 * `AuthContext` (already loaded by the access hook); the last login and device from the current
 * session row. Reading it is not audited (nothing changes).
 */
import type { MyProfile } from '@erp/shared';
import type { AuthContext } from '../../../core/auth/auth-context.js';
import { AppError } from '../../../core/http/app-error.js';
import type { Db } from '../../../db/client.js';
import { findCurrentSession } from './profile.repo.js';

export async function getMyProfile(db: Db, auth: AuthContext): Promise<MyProfile> {
  const current = await findCurrentSession(db, auth.user.id, auth.sessionId);
  // The session ended between the access check and this read (logged in elsewhere).
  if (!current) throw new AppError('unauthorized');
  return {
    name: auth.user.name,
    email: auth.user.email,
    mobile: auth.user.mobile,
    roleName: auth.role.name,
    companyName: auth.company.name,
    lastLoginAt: current.createdAt.toISOString(),
    signedInDevice: { userAgent: current.userAgent, ipAddress: current.ipAddress },
  };
}

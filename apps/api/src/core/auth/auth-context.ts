/**
 * The signed-in user as every handler sees them (`request.auth`): user, company, role and the
 * permission keys of the role, resolved ONCE per request by the access hook.
 *
 * `company.id` is the tenant of the request: every query is scoped by it (multi-tenant-rules
 * skill). It comes only from the session, never from the request.
 */
import {
  ALL_PERMISSIONS,
  type PermissionKey,
  type SessionCompany,
  type SessionResponse,
  type SessionRole,
  type SessionUser,
} from '@erp/shared';

export interface AccessSubject {
  user: SessionUser;
  company: SessionCompany;
  role: SessionRole;
  /** Admin: every key of the registry. Others: their role's ticked keys. */
  permissions: ReadonlySet<PermissionKey>;
}

export interface AuthContext extends AccessSubject {
  /** The Better Auth session row behind the cookie (change password keeps this one alive). */
  sessionId: string;
}

/** True when the subject may do `permission` (Admin may do everything). */
export function hasPermission(subject: AccessSubject, permission: PermissionKey): boolean {
  return subject.role.isAdmin || subject.permissions.has(permission);
}

/** The contract answer of signup, login, change password and `GET /api/auth/session`. */
export function toSessionResponse(subject: AccessSubject): SessionResponse {
  return {
    user: {
      id: subject.user.id,
      name: subject.user.name,
      email: subject.user.email,
      mobile: subject.user.mobile,
      mustChangePassword: subject.user.mustChangePassword,
    },
    company: {
      id: subject.company.id,
      name: subject.company.name,
      logoUpdatedAt: subject.company.logoUpdatedAt,
    },
    role: { id: subject.role.id, name: subject.role.name, isAdmin: subject.role.isAdmin },
    // Registry order, so the answer is stable.
    permissions: ALL_PERMISSIONS.filter((key) => subject.permissions.has(key)),
  };
}

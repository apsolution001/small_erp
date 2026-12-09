/**
 * The signed-in user and their company as every handler sees them (`request.auth`).
 *
 * `company.id` is the tenant of the request: future modules scope every query by it
 * (multi-tenant-rules skill). It comes only from the session, never from the request.
 */
import type { SessionCompany, SessionResponse, SessionUser } from '@erp/shared';

export interface AuthContext {
  user: SessionUser;
  company: SessionCompany;
  /** The Better Auth session row behind the cookie (change password keeps this one alive). */
  sessionId: string;
}

/** The contract answer of signup, login, change password and `GET /api/auth/session`. */
export function toSessionResponse(subject: Pick<AuthContext, 'user' | 'company'>): SessionResponse {
  return {
    user: {
      id: subject.user.id,
      name: subject.user.name,
      email: subject.user.email,
      mobile: subject.user.mobile,
      mustChangePassword: subject.user.mustChangePassword,
    },
    company: { id: subject.company.id, name: subject.company.name },
    // Roles and permissions are filled in by the roles step; until then the contract defaults.
    role: null,
    permissions: [],
  };
}

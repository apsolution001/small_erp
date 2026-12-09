import type { PermissionKey } from '@erp/shared';
import { useAuthenticatedSession } from '../auth/session-context';
import { hasPermission } from './permissions';

/** True when the logged-in user has `key`. Only for pages inside `RequireSession`. */
export function usePermission(key: PermissionKey): boolean {
  return hasPermission(useAuthenticatedSession(), key);
}

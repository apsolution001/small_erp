import type { PermissionKey } from '@erp/shared';
import type { ReactNode } from 'react';
import { usePermission } from './use-permission';

/**
 * Renders `children` only when the user has `permission` (else `fallback`, default nothing):
 *
 *   <Can permission="masters.uom.create"><Button>New unit</Button></Can>
 *
 * Hiding is a convenience; the API still refuses the action.
 */
export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: PermissionKey;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return usePermission(permission) ? children : fallback;
}

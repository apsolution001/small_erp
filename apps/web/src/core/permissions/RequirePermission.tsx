import type { PermissionKey } from '@erp/shared';
import { Outlet } from 'react-router';
import { ForbiddenPage } from '../pages/ForbiddenPage';
import { usePermission } from './use-permission';

/**
 * Route guard: renders the child routes when the user has `permission`, otherwise the 403 page
 * (the URL stays, so the user sees why). Screens use `<screen>.view`; create and edit routes use
 * their own action:
 *
 *   { path: 'uoms', element: <RequirePermission permission="masters.uom.view" />, children: [...] }
 */
export function RequirePermission({ permission }: { permission: PermissionKey }) {
  return usePermission(permission) ? <Outlet /> : <ForbiddenPage />;
}

/**
 * Permission checks for the web app. The API enforces every permission; the web app uses the same
 * keys only to hide menu entries, routes and buttons the user cannot use.
 *
 * Admin has every permission (and can't be restricted), so an admin session passes every check even
 * if its `permissions` list were incomplete.
 */
import {
  permissionKey,
  type PermissionKey,
  type ScreenKey,
  type SessionResponse,
} from '@erp/shared';

/** The parts of a session a permission check reads. */
export type PermissionSubject = Pick<SessionResponse, 'role' | 'permissions'>;

export function hasPermission(
  session: PermissionSubject | null | undefined,
  key: PermissionKey,
): boolean {
  if (!session) return false;
  if (session.role?.isAdmin === true) return true;
  return session.permissions.includes(key);
}

/** `<screen>.view`: the user may open the screen (and see it in the menu). */
export function canViewScreen(
  session: PermissionSubject | null | undefined,
  screen: ScreenKey,
): boolean {
  return hasPermission(session, permissionKey(screen, 'view'));
}

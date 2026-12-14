/**
 * The page links of the avatar menu, in order. Profile and Security are for everyone; Settings
 * (company settings) only with its view permission. Theme, Notifications and Log out are not
 * links and live in UserMenu.tsx.
 */
import { Settings, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';
import { ACCOUNT_PATHS } from '../account/account.api';
import { hasPermission, type PermissionSubject } from '../permissions/permissions';

export interface UserMenuLink {
  readonly id: 'profile' | 'security' | 'settings';
  readonly label: string;
  readonly path: string;
  readonly icon: LucideIcon;
}

const PROFILE: UserMenuLink = {
  id: 'profile',
  label: 'Profile',
  path: ACCOUNT_PATHS.profile,
  icon: UserRound,
};
const SECURITY: UserMenuLink = {
  id: 'security',
  label: 'Security',
  path: ACCOUNT_PATHS.security,
  icon: ShieldCheck,
};
const SETTINGS: UserMenuLink = {
  id: 'settings',
  label: 'Settings',
  path: '/settings/company',
  icon: Settings,
};

/** For every signed-in user. */
export const ACCOUNT_LINKS: readonly UserMenuLink[] = [PROFILE, SECURITY];

/** Company settings, only for users who may view it. */
export function settingsLink(session: PermissionSubject): UserMenuLink | null {
  return hasPermission(session, 'masters.company.view') ? SETTINGS : null;
}

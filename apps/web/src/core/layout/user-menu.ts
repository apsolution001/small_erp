/**
 * The page links of the avatar menu, in order. Profile, Security and What's new are for everyone; Settings
 * (company settings) only with its view permission. Theme, Notifications and Log out are not
 * links and live in UserMenu.tsx.
 */
import { Settings, ShieldCheck, Sparkles, UserRound, type LucideIcon } from 'lucide-react';
import { ACCOUNT_PATHS } from '../account/account.api';
import { WHATS_NEW_PATH } from '../announcements/announcements.api';
import { hasPermission, type PermissionSubject } from '../permissions/permissions';

export interface UserMenuLink {
  readonly id: 'profile' | 'security' | 'whats-new' | 'settings';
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
const WHATS_NEW: UserMenuLink = {
  id: 'whats-new',
  label: "What's new",
  path: WHATS_NEW_PATH,
  icon: Sparkles,
};
const SETTINGS: UserMenuLink = {
  id: 'settings',
  label: 'Settings',
  path: '/settings/company',
  icon: Settings,
};

/** For every signed-in user. */
export const ACCOUNT_LINKS: readonly UserMenuLink[] = [PROFILE, SECURITY, WHATS_NEW];

/** Company settings, only for users who may view it. */
export function settingsLink(session: PermissionSubject): UserMenuLink | null {
  return hasPermission(session, 'masters.company.view') ? SETTINGS : null;
}

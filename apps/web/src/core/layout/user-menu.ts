/**
 * The page links of the avatar menu, in order. Profile, Security and What's new are for everyone;
 * Sent emails and Settings (company settings) only with their view permission. Theme and Log out
 * are not links and live in UserMenu.tsx.
 */
import { SENT_EMAILS_PATH } from '@/modules/sales/invoice-email/invoice-email.api';
import { Mail, Settings, ShieldCheck, Sparkles, UserRound, type LucideIcon } from 'lucide-react';
import { ACCOUNT_PATHS } from '../account/account.api';
import { WHATS_NEW_PATH } from '../announcements/announcements.api';
import { hasPermission, type PermissionSubject } from '../permissions/permissions';

export interface UserMenuLink {
  readonly id: 'profile' | 'security' | 'whats-new' | 'sent-emails' | 'settings';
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
const SENT_EMAILS: UserMenuLink = {
  id: 'sent-emails',
  label: 'Sent emails',
  path: SENT_EMAILS_PATH,
  icon: Mail,
};
const SETTINGS: UserMenuLink = {
  id: 'settings',
  label: 'Settings',
  path: '/settings/company',
  icon: Settings,
};

/** For every signed-in user. */
export const ACCOUNT_LINKS: readonly UserMenuLink[] = [PROFILE, SECURITY, WHATS_NEW];

/** The links that need a permission: only those this user may open. */
export function permittedLinks(session: PermissionSubject): readonly UserMenuLink[] {
  return [
    ...(hasPermission(session, 'sales.invoice.view') ? [SENT_EMAILS] : []),
    ...(hasPermission(session, 'masters.company.view') ? [SETTINGS] : []),
  ];
}

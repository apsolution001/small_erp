/**
 * One readable line per platform audit row, for the team activity log. Rows about an organization
 * keep the sentence its own audit card shows (organizations/organization-audit.ts); this file adds
 * the team, announcements, settings and own-password rows. It reads only what the writers store in
 * `changes`; a missing value gives "?", never an error.
 */
import { changed, summarize, userLabel } from '../organizations/organization-audit.js';

type Changes = Record<string, unknown> | null;

const FIELD_LABELS: Readonly<Record<string, string>> = {
  legalName: 'legal name',
  gstin: 'GSTIN',
  address: 'address',
  city: 'city',
  stateCode: 'state',
  pincode: 'pincode',
  email: 'email',
  sacCode: 'SAC code',
  host: 'server',
  port: 'port',
  security: 'security',
  username: 'username',
  fromAddress: 'from address',
  fromName: 'from name',
  message: 'message',
  title: 'title',
  type: 'type',
  audience: 'audience',
  startsAt: 'start',
  endsAt: 'end',
  organizationIds: 'organizations',
};

/** The changed fields by name, e.g. " (address, GSTIN)"; empty when none is known. */
function fieldList(changes: Changes): string {
  const labels = Object.keys(changes ?? {}).flatMap((key) =>
    Object.hasOwn(FIELD_LABELS, key) ? [FIELD_LABELS[key]] : [],
  );
  const credential = changes?.credentialReplaced;
  if (typeof credential === 'object' && credential !== null && 'to' in credential) {
    if (credential.to === true) labels.push('password');
  }
  return labels.length === 0 ? '' : ` (${labels.join(', ')})`;
}

/** `title`: the announcement's title today (an edit or end row does not repeat it). */
export function describeActivity(action: string, changes: Changes, title: string | null): string {
  const announcement = changed(changes, 'title') ?? changed(changes, 'title', 'from') ?? title;
  switch (action) {
    case 'platform.user.create':
      return `Team member added: ${userLabel(changes)}`;
    case 'platform.user.deactivate':
      return `Team member deactivated: ${userLabel(changes)}`;
    case 'platform.user.activate':
      return `Team member activated: ${userLabel(changes)}`;
    case 'platform.user.logout':
      return `Team member logged out everywhere: ${userLabel(changes)}`;
    case 'platform.user.reset_password':
      return `Team member's password reset: ${userLabel(changes)}`;
    case 'platform.auth.password.changed':
      return 'Changed their own password';
    case 'platform.auth.password.change_failed':
      return 'Tried to change their own password: wrong current password';
    case 'platform.announcement.create':
      return `Announcement created: ${announcement ?? '?'}`;
    case 'platform.announcement.update':
      return `Announcement changed: ${announcement ?? '?'}${fieldList(changes)}`;
    case 'platform.announcement.end':
      return `Announcement ended: ${announcement ?? '?'}`;
    case 'platform.announcement.delete':
      return `Announcement deleted: ${announcement ?? '?'}`;
    case 'platform.billing_settings.update':
      return `Billing settings changed${fieldList(changes)}`;
    case 'platform.email_settings.update':
      return `Email settings changed${fieldList(changes)}`;
    case 'platform.email_settings.test': {
      const error = changed(changes, 'error');
      const to = changed(changes, 'to') ?? '?';
      return error === null ? `Test email sent to ${to}` : `Test email to ${to} failed: ${error}`;
    }
    default:
      return summarize(action, changes) ?? action;
  }
}

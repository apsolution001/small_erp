/**
 * Who is logged in to an organization (task A3), and who is online (owner 2026-12-30: the
 * Cipherverse team sees how many users are online now).
 *
 *   GET /api/platform/organizations/:id/sessions   → OrganizationSessions   `config.access: 'platform'`
 *
 * Logged in = has a session that has not expired (a user has one at a time). Online = used the app
 * in the last `ONLINE_WINDOW_MINUTES`; an app open on screen counts, because it asks for the
 * announcements every 3 minutes. Logging one user out: `platform-organization-users.ts`.
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const ONLINE_WINDOW_MINUTES = 5;

export const ORGANIZATION_SESSIONS_ROUTE = `${PLATFORM_BASE_PATH}/organizations/:id/sessions`;

const isoDateTime = z.iso.datetime({ offset: true });

export const organizationSessionSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  /** e.g. "Chrome on Windows · desktop"; null when the browser did not say. */
  device: z.string().nullable(),
  ip: z.string().nullable(),
  loggedInAt: isoDateTime,
  lastSeenAt: isoDateTime,
  online: z.boolean(),
});
export type OrganizationSession = z.infer<typeof organizationSessionSchema>;

/** Last active first. */
export const organizationSessionsSchema = z.object({ items: z.array(organizationSessionSchema) });
export type OrganizationSessions = z.infer<typeof organizationSessionsSchema>;

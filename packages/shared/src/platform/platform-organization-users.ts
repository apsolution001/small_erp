/**
 * What the Cipherverse team may do to a user of an organization (task B3; owner 2026-12-30). All
 * POST without a body, `config.access: 'platform'`, under `/api`:
 *
 *   /platform/organizations/:id/users/:userId/deactivate       → 204   no login, every session ends
 *   /platform/organizations/:id/users/:userId/activate         → 204   needs a free seat
 *   /platform/organizations/:id/users/:userId/logout           → 204   every session ends
 *   /platform/organizations/:id/users/:userId/reset-password   → OrganizationUserPassword
 *
 * The organization's own rules hold here too: it always keeps one active Admin, and it never has more
 * active users than seats. A reset gives a temporary password that is returned ONCE; the user must
 * change it at the next login (owner 2026-12-16).
 */
import { z } from 'zod';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

const USER_PATH = `${PLATFORM_BASE_PATH}/organizations/:id/users/:userId`;

export const PLATFORM_ORGANIZATION_USER_ROUTES = {
  deactivate: `${USER_PATH}/deactivate`,
  activate: `${USER_PATH}/activate`,
  logout: `${USER_PATH}/logout`,
  resetPassword: `${USER_PATH}/reset-password`,
} as const;

export const organizationUserParamsSchema = z.object({ id: z.uuid(), userId: z.uuid() });

/** Shown once to the team member, never stored in plain text. */
export const organizationUserPasswordSchema = z.object({
  email: z.string(),
  temporaryPassword: z.string(),
});
export type OrganizationUserPassword = z.infer<typeof organizationUserPasswordSchema>;

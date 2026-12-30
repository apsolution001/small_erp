/**
 * The Cipherverse team: who can log in to the master admin panel (task D1). Every route
 * `config.access: 'platform'`, under `/api`:
 *
 *   GET  /platform/team                       TeamMemberListQuery → TeamMemberListResponse
 *   POST /platform/team                       TeamMemberInput → IssuedPassword (201)   409 email_taken
 *   POST /platform/team/:id/deactivate        → 204   no login, every session ends
 *   POST /platform/team/:id/activate          → 204
 *   POST /platform/team/:id/logout            → 204   every session ends
 *   POST /platform/team/:id/reset-password    → IssuedPassword
 *
 * The team has no roles yet: every member may manage the others, but never their own login (they
 * use Change password and Log out). So the member who acts always stays, and the team can never
 * lock itself out.
 */
import { z } from 'zod';
import { emailSchema } from '../auth/auth.js';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_TEAM_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/team`,
  /** POST on the list path. */
  create: `${PLATFORM_BASE_PATH}/team`,
  deactivate: `${PLATFORM_BASE_PATH}/team/:id/deactivate`,
  activate: `${PLATFORM_BASE_PATH}/team/:id/activate`,
  logout: `${PLATFORM_BASE_PATH}/team/:id/logout`,
  resetPassword: `${PLATFORM_BASE_PATH}/team/:id/reset-password`,
} as const;

export const teamMemberParamsSchema = z.object({ id: z.uuid() });

export const teamMemberInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name.').max(100, 'Name is too long.'),
  email: emailSchema,
});
export type TeamMemberInput = z.input<typeof teamMemberInputSchema>;
export type TeamMemberValues = z.output<typeof teamMemberInputSchema>;

export const teamMemberSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  isActive: z.boolean(),
  /** True while the member has a temporary password. */
  mustChangePassword: z.boolean(),
  lastLoginAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type TeamMember = z.infer<typeof teamMemberSchema>;

/** Search: name and email. */
export const teamMemberListQuerySchema = listQuerySchema(['name', 'email', 'createdAt']);
export const teamMemberListResponseSchema = listResponseSchema(teamMemberSchema);

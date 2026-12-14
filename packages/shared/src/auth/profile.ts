/**
 * The signed-in user's own profile, shown read-only on the My profile and Security pages (owner
 * 2026-12-14: no self-editing; an admin changes name, email, mobile and role in Users).
 *
 *   GET /api/me/profile   200 MyProfile   (any signed-in user, their own data only)
 *
 * The user comes from the session, never from the request. One device at a time: the current
 * session IS the user's last login, so its start time and browser are the "last login" details.
 */
import { z } from 'zod';

export const ME_ROUTES = {
  profile: '/me/profile',
} as const;

export const myProfileSchema = z.object({
  name: z.string(),
  email: z.string(),
  mobile: z.string().nullable(),
  roleName: z.string(),
  companyName: z.string(),
  /** When the current (only) session started: the user's last login. */
  lastLoginAt: z.iso.datetime({ offset: true }),
  /** The browser of the current session, as sent at login. */
  signedInDevice: z.object({
    userAgent: z.string().nullable(),
    ipAddress: z.string().nullable(),
  }),
});
export type MyProfile = z.infer<typeof myProfileSchema>;

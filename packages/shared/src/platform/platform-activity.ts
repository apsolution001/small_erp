/**
 * Team activity log of the master admin (SecondBrain `projects/SmallERP/active/
 * admin-panel-upgrade` A4): what the Cipherverse team did, across every organization, newest first.
 * `config.access: 'platform'`, under `/api`:
 *
 *   GET /platform/activity   PlatformActivityQuery → PlatformActivityListResponse
 *
 * Every row of the platform audit trail except logins, lockouts and logouts, which the login audit
 * shows (`platform-login-audit.ts`). Dates are India days, both inclusive.
 */
import { z } from 'zod';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_ACTIVITY_ROUTE = `${PLATFORM_BASE_PATH}/activity`;

/** What an action was about (fixed list). */
export const PLATFORM_ACTIVITY_TYPES = {
  organizations: 'Organizations',
  users: 'Organization users',
  payments: 'Payments',
  announcements: 'Announcements',
  team: 'Team',
  settings: 'Settings',
} as const;
export const platformActivityTypeSchema = z.enum([
  'organizations',
  'users',
  'payments',
  'announcements',
  'team',
  'settings',
]);
export type PlatformActivityType = z.infer<typeof platformActivityTypeSchema>;

export const platformActivityQuerySchema = pageQuerySchema(['createdAt'])
  .pick({ page: true, pageSize: true })
  .extend({
    from: z.iso.date('Enter a valid date.').optional(),
    to: z.iso.date('Enter a valid date.').optional(),
    /** The team member who did it. */
    memberId: z.uuid().optional(),
    companyId: z.uuid().optional(),
    type: platformActivityTypeSchema.optional(),
  })
  .refine((query) => query.from === undefined || query.to === undefined || query.from <= query.to, {
    path: ['to'],
    error: 'The end date must be on or after the start date.',
  });
export type PlatformActivityQuery = z.input<typeof platformActivityQuerySchema>;

const namedSchema = z.object({ id: z.uuid(), name: z.string() });

export const platformActivityRowSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  /** Null when the system did it (an online payment, a server script). */
  member: namedSchema.nullable(),
  /** One line a person can read; the machine name (`platform.<thing>.<verb>`) when there is none. */
  summary: z.string(),
  /** The organization it was about, if any. */
  organization: namedSchema.nullable(),
  outcome: z.enum(['success', 'denied', 'failed']),
  ip: z.string().nullable(),
});
export type PlatformActivityRow = z.infer<typeof platformActivityRowSchema>;

export const platformActivityListResponseSchema = listResponseSchema(platformActivityRowSchema);
export type PlatformActivityListResponse = z.infer<typeof platformActivityListResponseSchema>;

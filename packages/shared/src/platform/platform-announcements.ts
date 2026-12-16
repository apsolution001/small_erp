/**
 * Announcements (owner approval 2026-12-16): C1 update banner + C2 What's new.
 *
 * The Cipherverse team writes notices in the platform panel; organization users see the ACTIVE
 * ones as banners at the top of the app and the Update-type ones on the What's new page.
 *
 * Platform routes (under `/api`, every one `config.access: 'platform'`):
 *
 *   GET  /platform/announcements              PlatformAnnouncementListQuery → list
 *   POST /platform/announcements              AnnouncementInput → PlatformAnnouncement (201)
 *   GET  /platform/announcements/:id          → PlatformAnnouncement
 *   PUT  /platform/announcements/:id          AnnouncementInput → PlatformAnnouncement
 *   DELETE /platform/announcements/:id        → 204 (a scheduled one only; 409 once started)
 *   POST /platform/announcements/:id/end      → PlatformAnnouncement (ends it now)
 *
 * Organization routes (under `/api`, `config.access: 'authenticated'`: any signed-in user, no
 * permission; the organization is ALWAYS the session's, never sent by the browser):
 *
 *   GET  /me/announcements                    → MyActiveAnnouncements (banners, newest first)
 *   POST /me/announcements/:id/dismiss        → 204 (closed for this user only)
 *   GET  /me/announcements/whats-new          WhatsNewQuery → WhatsNewListResponse
 *
 * Rules:
 * - Active = `startsAt <= now` and (`endsAt` null or `endsAt > now`). Scheduled = not started yet;
 *   ended = `endsAt <= now`.
 * - Audience ALL = every organization; SELECTED = only the chosen organizations (at least one).
 *   The organization side never receives the audience or the chosen organizations.
 * - Every type can be closed by the user (owner: one rule, always closable). A closed banner stays
 *   closed for that user only.
 * - Title and message are PLAIN TEXT: the web renders them as text, never as HTML.
 * - An ended announcement is history: it can no longer be edited or ended again.
 * - Only a SCHEDULED announcement (never shown) can be deleted; an active one is ended instead and
 *   an ended one stays as history.
 * - Closing a banner stays allowed while the organization's subscription is expired (read-only);
 *   a suspended organization gets nothing.
 * - What's new lists the started Update announcements meant for the organization (active or
 *   ended), newest first, whether or not the user closed the banner.
 */
import { z } from 'zod';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';
import { PLATFORM_BASE_PATH } from './platform-auth.js';

/* ------------------------------------------------------------------ fixed lists (backend) */

export const ANNOUNCEMENT_TYPES = {
  INFO: 'Info',
  UPDATE: 'Update',
  WARNING: 'Warning',
  MAINTENANCE: 'Maintenance',
} as const;
export type AnnouncementType = keyof typeof ANNOUNCEMENT_TYPES;
export const announcementTypeSchema = z.enum(['INFO', 'UPDATE', 'WARNING', 'MAINTENANCE'], {
  error: 'Choose the type of announcement.',
});

export const ANNOUNCEMENT_AUDIENCES = {
  ALL: 'All organizations',
  SELECTED: 'Chosen organizations',
} as const;
export type AnnouncementAudience = keyof typeof ANNOUNCEMENT_AUDIENCES;
export const announcementAudienceSchema = z.enum(['ALL', 'SELECTED'], {
  error: 'Choose who sees the announcement.',
});

/** Worked out from the dates at read time (never stored). */
export const ANNOUNCEMENT_STATUSES = {
  SCHEDULED: 'Scheduled',
  ACTIVE: 'Active',
  ENDED: 'Ended',
} as const;
export type AnnouncementStatus = keyof typeof ANNOUNCEMENT_STATUSES;
export const announcementStatusSchema = z.enum(['SCHEDULED', 'ACTIVE', 'ENDED']);

/* ------------------------------------------------------------------------------- limits */

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_MESSAGE_MAX = 1000;
/** Most organizations one announcement can be sent to (a request-size guard, not a business cap). */
export const ANNOUNCEMENT_MAX_ORGANIZATIONS = 1000;
/** Most banners an organization user gets at once (newest first). */
export const ANNOUNCEMENT_BANNER_LIMIT = 10;

/* -------------------------------------------------------------------------------- routes */

export const PLATFORM_ANNOUNCEMENT_ROUTES = {
  list: `${PLATFORM_BASE_PATH}/announcements`,
  detail: `${PLATFORM_BASE_PATH}/announcements/:id`,
  end: `${PLATFORM_BASE_PATH}/announcements/:id/end`,
} as const;

export const ME_ANNOUNCEMENT_ROUTES = {
  active: '/me/announcements',
  dismiss: '/me/announcements/:id/dismiss',
  whatsNew: '/me/announcements/whats-new',
} as const;

/** `:id` of an announcement route. */
export const announcementParamsSchema = z.object({ id: z.uuid() });

/* ------------------------------------------------------------------------- pure rules */

/** Scheduled / active / ended at `now`. */
export function announcementStatus(
  window: { startsAt: Date; endsAt: Date | null },
  now: Date,
): AnnouncementStatus {
  if (window.startsAt.getTime() > now.getTime()) return 'SCHEDULED';
  if (window.endsAt !== null && window.endsAt.getTime() <= now.getTime()) return 'ENDED';
  return 'ACTIVE';
}

/**
 * Only a SCHEDULED announcement (never shown to anyone) can be deleted. The API re-checks it under
 * the row lock; the web uses it to show the Delete button.
 */
export function canDeleteAnnouncement(status: AnnouncementStatus): boolean {
  return status === 'SCHEDULED';
}

/* --------------------------------------------------------------------------------- input */

// Plain text only. A title is one line: no control characters at all. A message may hold line
// breaks and tabs, nothing else below U+0020 (PostgreSQL text also refuses NUL).
// eslint-disable-next-line no-control-regex
const TITLE_CONTROL = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const MESSAGE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const titleSchema = z
  .string({ error: 'Enter the title.' })
  .trim()
  .min(1, 'Enter the title.')
  .max(ANNOUNCEMENT_TITLE_MAX, `Use at most ${String(ANNOUNCEMENT_TITLE_MAX)} characters.`)
  .refine((value) => !TITLE_CONTROL.test(value), 'Use plain text on one line.');

const messageSchema = z
  .string({ error: 'Enter the message.' })
  .trim()
  .min(1, 'Enter the message.')
  .max(ANNOUNCEMENT_MESSAGE_MAX, `Use at most ${String(ANNOUNCEMENT_MESSAGE_MAX)} characters.`)
  .refine((value) => !MESSAGE_CONTROL.test(value), 'Use plain text only.');

const dateTimeSchema = (message: string) => z.iso.datetime({ offset: true, error: message });

/** Empty text → undefined (start = now on create, unchanged on edit). */
const startsAtSchema = z
  .union([z.literal(''), dateTimeSchema('Enter a valid start date and time.')])
  .optional()
  .transform((value) => (value === '' || value === undefined ? undefined : value));

/** Empty text or null → null (no end). */
const endsAtSchema = z
  .union([z.literal(''), z.null(), dateTimeSchema('Enter a valid end date and time.')])
  .optional()
  .transform((value) => (value === '' || value === undefined ? null : value));

/**
 * Create or edit an announcement. `organizationIds` matter only for SELECTED (at least one; ALL
 * stores none). `endsAt` must be after the start (checked here when both are sent, and by the API
 * against "now" when the start is left empty).
 */
export const announcementInputSchema = z
  .object({
    title: titleSchema,
    message: messageSchema,
    type: announcementTypeSchema,
    audience: announcementAudienceSchema,
    organizationIds: z
      .array(z.uuid('Choose organizations from the list.'))
      .max(
        ANNOUNCEMENT_MAX_ORGANIZATIONS,
        `Choose at most ${String(ANNOUNCEMENT_MAX_ORGANIZATIONS)} organizations.`,
      )
      .prefault([]),
    startsAt: startsAtSchema,
    endsAt: endsAtSchema,
  })
  .superRefine((value, ctx) => {
    if (value.audience === 'SELECTED' && value.organizationIds.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['organizationIds'],
        message: 'Choose at least one organization.',
      });
    }
    if (
      value.startsAt !== undefined &&
      value.endsAt !== null &&
      Date.parse(value.endsAt) <= Date.parse(value.startsAt)
    ) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End after the start.' });
    }
  })
  .transform((value) => ({
    ...value,
    // One row per organization; ALL keeps none.
    organizationIds: value.audience === 'ALL' ? [] : [...new Set(value.organizationIds)],
  }));
export type AnnouncementInput = z.input<typeof announcementInputSchema>;
export type AnnouncementValues = z.output<typeof announcementInputSchema>;

/* ------------------------------------------------------------------------- platform side */

const isoDateTime = z.iso.datetime({ offset: true });

export const platformAnnouncementRowSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  message: z.string(),
  type: announcementTypeSchema,
  audience: announcementAudienceSchema,
  /** SELECTED: how many organizations; ALL: 0. */
  organizationCount: z.int().nonnegative(),
  startsAt: isoDateTime,
  endsAt: isoDateTime.nullable(),
  status: announcementStatusSchema,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type PlatformAnnouncementRow = z.infer<typeof platformAnnouncementRowSchema>;

export const platformAnnouncementSchema = platformAnnouncementRowSchema.extend({
  /** SELECTED: the chosen organizations, by name; ALL: empty. */
  organizations: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type PlatformAnnouncement = z.infer<typeof platformAnnouncementSchema>;

/** Search: title. Without `sort`: the latest start first. */
export const platformAnnouncementListQuerySchema = pageQuerySchema([
  'startsAt',
  'title',
  'createdAt',
]).extend({
  type: announcementTypeSchema.optional(),
  status: announcementStatusSchema.optional(),
});
export type PlatformAnnouncementListQuery = z.input<typeof platformAnnouncementListQuerySchema>;

export const platformAnnouncementListResponseSchema = listResponseSchema(
  platformAnnouncementRowSchema,
);
export type PlatformAnnouncementListResponse = z.infer<
  typeof platformAnnouncementListResponseSchema
>;

/* ----------------------------------------------------------------------- organization side */

/** What an organization user sees: no audience, no target organizations. */
export const myAnnouncementSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  message: z.string(),
  type: announcementTypeSchema,
  startsAt: isoDateTime,
  endsAt: isoDateTime.nullable(),
});
export type MyAnnouncement = z.infer<typeof myAnnouncementSchema>;

/** The active, not-closed banners, newest start first (at most `ANNOUNCEMENT_BANNER_LIMIT`). */
export const myActiveAnnouncementsSchema = z.object({ items: z.array(myAnnouncementSchema) });
export type MyActiveAnnouncements = z.infer<typeof myActiveAnnouncementsSchema>;

/** What's new: paging only, newest start first. */
export const whatsNewQuerySchema = pageQuerySchema(['startsAt']).pick({
  page: true,
  pageSize: true,
});
export type WhatsNewQuery = z.input<typeof whatsNewQuerySchema>;

export const whatsNewListResponseSchema = listResponseSchema(myAnnouncementSchema);
export type WhatsNewListResponse = z.infer<typeof whatsNewListResponseSchema>;

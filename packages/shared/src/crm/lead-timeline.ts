/**
 * Lead timeline (owner, 2026-12-23: "I want to track activity on a lead"): one history of a lead,
 * newest first, showing who did what and when. It is read from the audit trail, so it covers the
 * lead itself (incl. its stage moves, won and lost), its contact persons, its activities and its quotations.
 *
 * `GET /api/crm/leads/:id/timeline?cursor=…&limit=50` (permission `crm.lead.view`). Activity,
 * contact person and quotation events are included only for a user who may also view those
 * screens (`crm.followUp.view`, `crm.contact.view`, `sales.quotation.view`).
 *
 * Every text is built on the SERVER in plain English, with the labels of the fixed lists and user,
 * customer and lead names (never a raw id): the browser shows `title` and `details` as they are.
 * Paging is by cursor (stable order: `at` newest first, then `id`): pass `nextCursor` back as
 * `cursor` until it is null. Treat the cursor as opaque text.
 */
import { z } from 'zod';

export const LEAD_TIMELINE_DEFAULT_LIMIT = 50;
export const LEAD_TIMELINE_MAX_LIMIT = 100;

export const leadTimelineEventKindSchema = z.enum([
  'LEAD_CREATED',
  'LEAD_UPDATED',
  'LEAD_CONVERTED',
  'CONTACT_PERSON_ADDED',
  'CONTACT_PERSON_UPDATED',
  'CONTACT_PERSON_REMOVED',
  'CONTACT_PERSON_RESTORED',
  'CONTACT_PERSON_MOVED',
  'ACTIVITY_PLANNED',
  'ACTIVITY_UPDATED',
  'ACTIVITY_DONE',
  'ACTIVITY_CANCELLED',
  'LEAD_STAGE_CHANGED',
  'LEAD_WON',
  'LEAD_LOST',
  'QUOTATION_CREATED',
  'QUOTATION_UPDATED',
  'QUOTATION_SENT',
  'QUOTATION_CANCELLED',
  'QUOTATION_DELETED',
]);
export type LeadTimelineEventKind = z.infer<typeof leadTimelineEventKindSchema>;

/** What an event can open on screen. */
export const leadTimelineLinkTypeSchema = z.enum([
  'ACTIVITY',
  'CONTACT_PERSON',
  'CUSTOMER',
  'QUOTATION',
]);
export type LeadTimelineLinkType = z.infer<typeof leadTimelineLinkTypeSchema>;

export const leadTimelineLinkSchema = z.object({
  type: leadTimelineLinkTypeSchema,
  id: z.uuid(),
});
export type LeadTimelineLink = z.infer<typeof leadTimelineLinkSchema>;

/** One changed (or, on a created record, first) field: user-facing label and values. */
export const leadTimelineDetailSchema = z.object({
  label: z.string(),
  /** null: empty before (or the record was just created). */
  from: z.string().nullable(),
  /** null: emptied. */
  to: z.string().nullable(),
});
export type LeadTimelineDetail = z.infer<typeof leadTimelineDetailSchema>;

export const leadTimelineEventSchema = z.object({
  /** Unique and stable (the audit row behind the event). */
  id: z.uuid(),
  kind: leadTimelineEventKindSchema,
  at: z.iso.datetime({ offset: true }),
  /** Who did it; null when the trail has no user (system change). */
  by: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Ready to show, e.g. "Status changed from Contacted to Qualified". */
  title: z.string(),
  /** Field changes, in form order; empty when the title says it all. */
  details: z.array(leadTimelineDetailSchema),
  link: leadTimelineLinkSchema.nullable(),
});
export type LeadTimelineEvent = z.infer<typeof leadTimelineEventSchema>;

/** `<microseconds since 1970 UTC>.<event id>`: where the previous page ended. */
const CURSOR_PATTERN = /^\d{1,17}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const leadTimelineQuerySchema = z.object({
  cursor: z
    .string()
    .regex(CURSOR_PATTERN, 'This page link is not valid. Reload the timeline.')
    .optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LEAD_TIMELINE_MAX_LIMIT)
    .default(LEAD_TIMELINE_DEFAULT_LIMIT),
});
export type LeadTimelineQuery = z.input<typeof leadTimelineQuerySchema>;

export const leadTimelineResponseSchema = z.object({
  items: z.array(leadTimelineEventSchema),
  /** Pass back as `cursor` for the next (older) page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type LeadTimelineResponse = z.infer<typeof leadTimelineResponseSchema>;

/**
 * Announcement form values ↔ API input. Pure, unit-tested.
 *
 * The browser's `datetime-local` input holds a LOCAL date-time without a zone
 * (`2026-12-16T09:30`); the API takes an ISO instant with its offset. The conversion happens only
 * here, in the user's own time zone. No validation: a value the browser cannot read is sent as
 * typed and the API answers with the field error.
 */
import { format } from 'date-fns';
import { recordOptions } from '@/core/forms/select-options';
import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_TYPES,
  type AnnouncementAudience,
  type AnnouncementInput,
  type AnnouncementType,
  type PlatformAnnouncement,
} from '@erp/shared';

export interface AnnouncementFormValues {
  title: string;
  message: string;
  /** `''` until chosen. */
  type: AnnouncementType | '';
  audience: AnnouncementAudience;
  /** The chosen organizations (SELECTED only). */
  organizationIds: string[];
  /** `datetime-local` text; `''` = now (new) or unchanged (edit). */
  startsAt: string;
  /** `datetime-local` text; `''` = no end. */
  endsAt: string;
}

export const ANNOUNCEMENT_FIELDS = [
  'title',
  'message',
  'type',
  'audience',
  'organizationIds',
  'startsAt',
  'endsAt',
] as const;

export const ANNOUNCEMENT_TYPE_OPTIONS = recordOptions(ANNOUNCEMENT_TYPES);
export const ANNOUNCEMENT_AUDIENCE_OPTIONS = recordOptions(ANNOUNCEMENT_AUDIENCES);

const LOCAL_FORMAT = "yyyy-MM-dd'T'HH:mm";

/** An instant → `datetime-local` text in the browser's zone. */
export function toLocalInput(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? '' : format(date, LOCAL_FORMAT);
}

/**
 * `datetime-local` text → ISO instant. Empty stays empty; text the browser cannot read is sent as
 * typed so the API reports it under the field.
 */
export function toIsoInstant(local: string): string {
  const text = local.trim();
  if (text === '') return '';
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? text : date.toISOString();
}

/** A new announcement: every organization, starting now (shown as the current minute). */
export function emptyAnnouncementValues(now: Date): AnnouncementFormValues {
  return {
    title: '',
    message: '',
    type: '',
    audience: 'ALL',
    organizationIds: [],
    startsAt: toLocalInput(now),
    endsAt: '',
  };
}

/** The saved announcement, for the edit form. */
export function announcementValues(announcement: PlatformAnnouncement): AnnouncementFormValues {
  return {
    title: announcement.title,
    message: announcement.message,
    type: announcement.type,
    audience: announcement.audience,
    organizationIds: announcement.organizations.map((organization) => organization.id),
    startsAt: toLocalInput(announcement.startsAt),
    endsAt: announcement.endsAt === null ? '' : toLocalInput(announcement.endsAt),
  };
}

/**
 * The API input. ALL sends no organizations; an unchosen type is refused by the API.
 *
 * Editing (`saved` given): the input shows dates to the minute, so a date the user did not change
 * is sent as the saved instant (start: left empty = keep the stored one), never rounded to the
 * minute, so an untouched date is not reported as changed.
 */
export function toAnnouncementInput(
  values: AnnouncementFormValues,
  saved?: PlatformAnnouncement,
): AnnouncementInput {
  const startUnchanged = saved !== undefined && values.startsAt === toLocalInput(saved.startsAt);
  const savedEnd = saved?.endsAt ?? null;
  const endUnchanged = savedEnd !== null && values.endsAt === toLocalInput(savedEnd);
  return {
    title: values.title,
    message: values.message,
    type: values.type as AnnouncementType,
    audience: values.audience,
    organizationIds: values.audience === 'SELECTED' ? values.organizationIds : [],
    startsAt: startUnchanged ? '' : toIsoInstant(values.startsAt),
    endsAt: endUnchanged ? savedEnd : toIsoInstant(values.endsAt),
  };
}

/**
 * Announcements written by the Cipherverse team (owner approval 2026-12-16, C1 + C2). Every write
 * is ONE platform transaction (`app.db.transaction`, never `withTenant`) with its
 * `writePlatformAudit` row: `platform.announcement.create | update | end | delete`.
 *
 * Rules applied here (the shared schema already checked lengths, plain text, the type, the
 * audience, "at least one organization" and end-after-start when both dates were sent):
 * - an empty start = now (create) or the stored start (edit); the end must be after the start;
 * - every chosen organization must exist (a field error on `organizationIds` otherwise);
 * - an ENDED announcement is history: edit and end are refused (409 `not_allowed`);
 * - "End now" needs a started announcement: a scheduled one has not been shown yet, so ending it
 *   "now" would put the end before its start; its dates are edited instead.
 * - Delete only a SCHEDULED announcement (owner decision 2026-12-16): it has never been shown, so
 *   nothing of it can be missing from anyone's history. A started one is refused (409
 *   `not_allowed`): an active one is ended instead, an ended one stays as history. The audit row
 *   keeps the announcement's id and its facts (`platform_audit_log.entity_id` has no foreign key).
 * Edits, end and delete lock the row (`FOR UPDATE`) and re-check it, so two team members acting at
 * once queue up.
 */
import {
  announcementStatus,
  type AnnouncementValues,
  type PlatformAnnouncement,
} from '@erp/shared';
import { changedFields } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import { writePlatformAudit } from '../../../core/platform/platform-audit.js';
import type { Tx } from '../../../db/client.js';
import type { PlatformServiceContext } from '../platform-common/platform-context.js';
import {
  deleteAnnouncement as deleteAnnouncementRow,
  existingOrganizationIds,
  findAnnouncement,
  findTargetOrganizations,
  insertAnnouncement,
  replaceTargets,
  toAnnouncementRow,
  updateAnnouncement as updateAnnouncementRow,
  type AnnouncementRecord,
} from './announcements.repo.js';

export const ANNOUNCEMENT_NOT_FOUND = 'This announcement was not found.';
const ALREADY_ENDED = 'This announcement has ended. It can no longer be changed.';
const NOT_STARTED =
  'This announcement has not started yet, so it cannot be ended now. Change its start or end date instead.';
const DELETE_ACTIVE =
  'This announcement has already been shown, so it cannot be deleted. End it instead.';
const DELETE_ENDED =
  'This announcement has already been shown, so it cannot be deleted. It stays in the history.';

type Queryable = PlatformServiceContext['db'] | Tx;

async function toDetail(
  q: Queryable,
  row: AnnouncementRecord,
  now: Date,
): Promise<PlatformAnnouncement> {
  const organizations = await findTargetOrganizations(q, row.id);
  return { ...toAnnouncementRow(row, organizations.length, now), organizations };
}

/** The start and end to store; throws a field error when the end is not after the start. */
function windowOf(
  values: AnnouncementValues,
  fallbackStart: Date,
): { startsAt: Date; endsAt: Date | null } {
  const startsAt = values.startsAt === undefined ? fallbackStart : new Date(values.startsAt);
  const endsAt = values.endsAt === null ? null : new Date(values.endsAt);
  if (endsAt !== null && endsAt.getTime() <= startsAt.getTime()) {
    throw fieldErrors([{ path: 'endsAt', message: 'End after the start.' }]);
  }
  return { startsAt, endsAt };
}

/** Refuses ids that are no organization (removed, mistyped or forged). */
async function assertOrganizationsExist(tx: Tx, ids: readonly string[]): Promise<void> {
  const found = await existingOrganizationIds(tx, ids);
  if (ids.some((id) => !found.has(id))) {
    throw fieldErrors([
      {
        path: 'organizationIds',
        message: 'One of the chosen organizations no longer exists. Choose again.',
      },
    ]);
  }
}

/** What the audit trail keeps of an announcement's editable facts. */
function auditFacts(row: AnnouncementRecord, organizationIds: readonly string[]) {
  return {
    title: row.title,
    message: row.message,
    type: row.type,
    audience: row.audience,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt === null ? null : row.endsAt.toISOString(),
    organizationIds: [...organizationIds].sort(),
  };
}

export async function getAnnouncement(
  ctx: PlatformServiceContext,
  id: string,
): Promise<PlatformAnnouncement> {
  const row = await findAnnouncement(ctx.db, id);
  if (!row) throw new AppError('not_found', ANNOUNCEMENT_NOT_FOUND);
  return toDetail(ctx.db, row, ctx.now);
}

export function createAnnouncement(
  ctx: PlatformServiceContext,
  values: AnnouncementValues,
): Promise<PlatformAnnouncement> {
  const window = windowOf(values, ctx.now);
  return ctx.db.transaction(async (tx) => {
    await assertOrganizationsExist(tx, values.organizationIds);
    const row = await insertAnnouncement(tx, {
      title: values.title,
      message: values.message,
      type: values.type,
      audience: values.audience,
      ...window,
      createdBy: ctx.platformUserId,
    });
    await replaceTargets(tx, row.id, values.organizationIds);
    const facts = auditFacts(row, values.organizationIds);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.announcement.create',
      entityType: 'announcement',
      entityId: row.id,
      changes: Object.fromEntries(Object.entries(facts).map(([key, to]) => [key, { to }])),
    });
    return toDetail(tx, row, ctx.now);
  });
}

/** Locks the announcement; 404 when unknown, 409 when it has already ended. */
async function lockOpenAnnouncement(tx: Tx, id: string, now: Date): Promise<AnnouncementRecord> {
  const row = await findAnnouncement(tx, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', ANNOUNCEMENT_NOT_FOUND);
  if (announcementStatus(row, now) === 'ENDED') throw new AppError('not_allowed', ALREADY_ENDED);
  return row;
}

export function updateAnnouncement(
  ctx: PlatformServiceContext,
  id: string,
  values: AnnouncementValues,
): Promise<PlatformAnnouncement> {
  return ctx.db.transaction(async (tx) => {
    const before = await lockOpenAnnouncement(tx, id, ctx.now);
    const window = windowOf(values, before.startsAt);
    await assertOrganizationsExist(tx, values.organizationIds);
    const beforeTargets = (await findTargetOrganizations(tx, id)).map((org) => org.id);
    const row = await updateAnnouncementRow(tx, id, {
      title: values.title,
      message: values.message,
      type: values.type,
      audience: values.audience,
      ...window,
      updatedBy: ctx.platformUserId,
    });
    await replaceTargets(tx, id, values.organizationIds);
    const changes = changedFields(
      auditFacts(before, beforeTargets),
      auditFacts(row, values.organizationIds),
    );
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.announcement.update',
      entityType: 'announcement',
      entityId: id,
      changes: changes ?? {},
    });
    return toDetail(tx, row, ctx.now);
  });
}

/** Ends a started announcement now: banners disappear on the users' next refresh. */
export function endAnnouncement(
  ctx: PlatformServiceContext,
  id: string,
): Promise<PlatformAnnouncement> {
  return ctx.db.transaction(async (tx) => {
    const before = await lockOpenAnnouncement(tx, id, ctx.now);
    // Not started (or starting this very instant): an end "now" would not be after the start.
    if (before.startsAt.getTime() >= ctx.now.getTime()) {
      throw new AppError('not_allowed', NOT_STARTED);
    }
    const row = await updateAnnouncementRow(tx, id, {
      endsAt: ctx.now,
      updatedBy: ctx.platformUserId,
    });
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.announcement.end',
      entityType: 'announcement',
      entityId: id,
      changes: {
        endsAt: {
          from: before.endsAt === null ? null : before.endsAt.toISOString(),
          to: ctx.now.toISOString(),
        },
      },
    });
    return toDetail(tx, row, ctx.now);
  });
}

/**
 * Deletes an announcement that has never been shown (start still in the future at `ctx.now`),
 * with its chosen organizations. The row is locked and its status re-checked inside the
 * transaction, so a concurrent edit that moved the start into the past wins and the delete is
 * refused. 404 when unknown, 409 once started.
 */
export function deleteAnnouncement(ctx: PlatformServiceContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const before = await findAnnouncement(tx, id, { forUpdate: true });
    if (!before) throw new AppError('not_found', ANNOUNCEMENT_NOT_FOUND);
    const status = announcementStatus(before, ctx.now);
    if (status === 'ACTIVE') throw new AppError('not_allowed', DELETE_ACTIVE);
    if (status === 'ENDED') throw new AppError('not_allowed', DELETE_ENDED);
    const targets = (await findTargetOrganizations(tx, id)).map((org) => org.id);
    await deleteAnnouncementRow(tx, id);
    const facts = auditFacts(before, targets);
    await writePlatformAudit(tx, ctx.actor, {
      action: 'platform.announcement.delete',
      entityType: 'announcement',
      entityId: id,
      changes: Object.fromEntries(Object.entries(facts).map(([key, from]) => [key, { from }])),
    });
  });
}

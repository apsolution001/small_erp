/**
 * The signed-in user's announcements (C1 banners, C2 What's new). The company is ALWAYS the
 * session's (`ctx.scope.companyId`), never a value from the request; the user is the session's.
 *
 * Banners and the close run in ONE transaction each: the platform announcement is read first on
 * the API's own connection (the tenant role has no rights on it), then the transaction enters the
 * tenant (`enterTenant`: company setting + tenant role, transaction-local) for the user's own
 * dismissals, which are behind FORCE RLS.
 *
 * Not audited: closing a banner is a personal display choice (like the dashboard layout), not
 * business data.
 */
import {
  ANNOUNCEMENT_BANNER_LIMIT,
  type MyActiveAnnouncements,
  type WhatsNewListResponse,
} from '@erp/shared';
import { AppError } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { enterTenant } from '../../../core/tenant/with-tenant.js';
import {
  findActiveForCompany,
  findDismissedIds,
  insertDismissal,
  isStartedAndVisible,
  listWhatsNew,
} from './my-announcements.repo.js';

export const MY_ANNOUNCEMENT_NOT_FOUND = 'This announcement was not found.';

/**
 * How many of the newest active announcements are looked at before the user's closed ones are
 * left out. Bounds the read; only a user who closed more than
 * `ACTIVE_SCAN_LIMIT - ANNOUNCEMENT_BANNER_LIMIT` of the newest active ones at once could miss an
 * older one, which the platform never has in practice.
 */
export const ACTIVE_SCAN_LIMIT = 100;

/** Active announcements for this company that this user has not closed, newest first. */
export function listMyActiveAnnouncements(
  ctx: ServiceContext,
  now: Date,
): Promise<MyActiveAnnouncements> {
  const { companyId, userId } = ctx.scope;
  return ctx.db.transaction(
    async (tx) => {
      const active = await findActiveForCompany(tx, companyId, now, ACTIVE_SCAN_LIMIT);
      if (active.length === 0) return { items: [] };
      await enterTenant(tx, companyId);
      const dismissed = await findDismissedIds(
        { tx, companyId },
        userId,
        active.map((announcement) => announcement.id),
      );
      const items = active
        .filter((announcement) => !dismissed.has(announcement.id))
        .slice(0, ANNOUNCEMENT_BANNER_LIMIT);
      return { items };
    },
    { accessMode: 'read only' },
  );
}

/**
 * Closes the banner for this user only. 404 for an id that is not a started announcement meant
 * for this company (another organization's, a scheduled one, or none), so nothing about other
 * organizations' announcements can be learnt. Closing twice is fine.
 */
export function dismissMyAnnouncement(ctx: ServiceContext, id: string, now: Date): Promise<void> {
  const { companyId, userId } = ctx.scope;
  return ctx.db.transaction(async (tx) => {
    if (!(await isStartedAndVisible(tx, companyId, id, now))) {
      throw new AppError('not_found', MY_ANNOUNCEMENT_NOT_FOUND);
    }
    await enterTenant(tx, companyId);
    await insertDismissal({ tx, companyId }, userId, id);
  });
}

/** What's new: this company's started Update announcements, newest first, paged. */
export async function listMyWhatsNew(
  ctx: ServiceContext,
  now: Date,
  paging: { page: number; pageSize: number },
): Promise<WhatsNewListResponse> {
  const page = await listWhatsNew(ctx.db, ctx.scope.companyId, now, paging);
  return { ...page, page: paging.page, pageSize: paging.pageSize };
}

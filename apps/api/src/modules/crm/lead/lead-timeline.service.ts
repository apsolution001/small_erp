/**
 * Lead timeline (contract `crm/lead-timeline.ts`, owner 2026-12-23): the lead's history, newest
 * first, read from the audit trail in ONE tenant transaction.
 *
 * - The lead must be a lead of the session's company; another company's id is "not found" (404),
 *   as `getLead` answers.
 * - The route checks `crm.lead.view`. Inside, the related records' events are kept only for a user
 *   who may also view them: contact persons `crm.contact.view`, activities `crm.followUp.view`,
 *   quotations `sales.quotation.view` (Admin sees all). The filter is part of the query, so a
 *   hidden kind never fills a page or moves the cursor. The lead's own rows (incl. its stage
 *   moves, won and lost) are always shown.
 * - A related record's rows are shown while it belonged to the lead (`membershipOf`).
 * - Paging is keyset: `(created_at, id) < cursor`, newest first. One extra row is read to know
 *   whether an older page exists; `nextCursor` points at the last row of this page.
 * - Reading the timeline is not audited (a read of the lead, like `GET /api/crm/leads/:id`).
 */
import type { LeadTimelineResponse } from '@erp/shared';
import { hasPermission, type AccessSubject } from '../../../core/auth/auth-context.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findLeadReference } from './lead.repo.js';
import { timelineReferences, toTimelineEvent } from './lead-timeline.format.js';
import {
  findCurrentMembers,
  findLeadLinkChanges,
  findTimelineRows,
  loadTimelineLookups,
  type TimelineCursor,
} from './lead-timeline.repo.js';
import {
  membershipOf,
  TIMELINE_CHILD_SOURCES,
  type LeadMembership,
  type TimelineChildSource,
} from './lead-timeline.sources.js';

const NOT_FOUND = 'This lead was not found. It may have been removed.';

/** A parsed timeline query (`leadTimelineQuerySchema` output). */
export interface LeadTimelineQueryData {
  cursor?: string | undefined;
  limit: number;
}

/** The related-record sources this user may see. */
export function visibleSources(subject: AccessSubject): TimelineChildSource[] {
  return TIMELINE_CHILD_SOURCES.filter((source) => hasPermission(subject, source.permission));
}

/** `<micros>.<id>` (format checked by the shared schema) → its parts. */
export function parseCursor(cursor: string | undefined): TimelineCursor | null {
  if (cursor === undefined) return null;
  const dot = cursor.indexOf('.');
  return { atMicros: cursor.slice(0, dot), id: cursor.slice(dot + 1) };
}

async function leadMembership(
  t: TenantTx,
  leadId: string,
  sources: readonly TimelineChildSource[],
): Promise<LeadMembership> {
  const changes = await findLeadLinkChanges(t, leadId, sources);
  const current = await findCurrentMembers(t, leadId, sources);
  return membershipOf(leadId, changes, current);
}

export function getLeadTimeline(
  ctx: ServiceContext,
  subject: AccessSubject,
  leadId: string,
  query: LeadTimelineQueryData,
): Promise<LeadTimelineResponse> {
  const sources = visibleSources(subject);
  const cursor = parseCursor(query.cursor);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const lead = await findLeadReference(t, leadId);
    if (!lead) throw new AppError('not_found', NOT_FOUND);
    const membership = await leadMembership(t, leadId, sources);
    const rows = await findTimelineRows(t, {
      leadId,
      sources,
      membership,
      cursor,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const lookups = await loadTimelineLookups(t, timelineReferences(page));
    const items = page.flatMap((row) => toTimelineEvent(row, leadId, lookups) ?? []);
    const last = page.at(-1);
    const hasMore = rows.length > query.limit && last !== undefined;
    return { items, nextCursor: hasMore ? `${last.atMicros}.${last.id}` : null };
  });
}

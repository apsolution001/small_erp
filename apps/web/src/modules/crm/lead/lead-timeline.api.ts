/**
 * CRM → Leads: the lead's timeline (contract `crm/lead-timeline.ts`).
 *
 *   GET /crm/leads/:id/timeline?cursor&limit   one page, newest first   → useTimeline
 *
 * The cache key lives under the lead's own record key (`['crm', 'lead', 'detail', id, 'timeline']`),
 * so everything that already refreshes the lead refreshes its history too, without touching other
 * modules: a contact person save refreshes `['crm', 'lead']`, converting refreshes the lead's
 * `detail` key, a stage move refreshes this key. Activities are saved on their own pages, so the
 * timeline is fetched again every time it is shown (`refetchOnMount: 'always'`): coming back to
 * the lead after an edit there shows the new event.
 */
import { leadTimelineResponseSchema, type LeadTimelineEvent } from '@erp/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { leadApi } from './lead.api';

export const leadTimelineKeys = {
  /** One lead's whole timeline (every loaded page). */
  timeline: (leadId: string) => [...leadApi.keys.detail(leadId), 'timeline'] as const,
};

export const leadTimelineApi = {
  keys: leadTimelineKeys,

  /** The lead's events, newest first; `fetchNextPage()` loads the next (older) page. */
  useTimeline(leadId: string) {
    return useInfiniteQuery({
      queryKey: leadTimelineKeys.timeline(leadId),
      queryFn: ({ pageParam, signal }) =>
        api.get(`/crm/leads/${leadId}/timeline`, leadTimelineResponseSchema, {
          query: pageParam === null ? {} : { cursor: pageParam },
          signal,
        }),
      initialPageParam: null as string | null,
      getNextPageParam: (last) => last.nextCursor,
      refetchOnMount: 'always',
      select: (data): readonly LeadTimelineEvent[] => data.pages.flatMap((page) => page.items),
    });
  },
};

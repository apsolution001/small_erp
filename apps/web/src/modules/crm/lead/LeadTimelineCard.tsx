import type {
  LeadTimelineDetail,
  LeadTimelineEvent,
  LeadTimelineEventKind,
  LeadTimelineLink,
  PermissionKey,
} from '@erp/shared';
import { CalendarClock, CircleAlert, Contact, Kanban, Target } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { useLinkWithReturnTo } from '@/core/navigation/use-return-to';
import { formatDateTime } from '@/core/page/format';
import { usePermission } from '@/core/permissions/use-permission';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { contactPaths } from '../contact/contact.api';
import { followUpPaths } from '../follow-up/follow-up.api';
import { opportunityPaths } from '../opportunity/opportunity.api';
import { leadTimelineApi } from './lead-timeline.api';

/** The sidebar icon of the screen an event belongs to (lead, contact person, activity, opportunity). */
function KindIcon({ kind }: { kind: LeadTimelineEventKind }) {
  if (kind.startsWith('CONTACT_PERSON_')) return <Contact aria-hidden />;
  if (kind.startsWith('ACTIVITY_')) return <CalendarClock aria-hidden />;
  if (kind.startsWith('OPPORTUNITY_')) return <Kanban aria-hidden />;
  return <Target aria-hidden />;
}

/** Where a link opens, its button text and the permission that page needs. */
const LINK_TARGETS: Record<
  LeadTimelineLink['type'],
  { path: (id: string) => string; label: string; permission: PermissionKey }
> = {
  ACTIVITY: { path: followUpPaths.view, label: 'Open activity', permission: 'crm.followUp.view' },
  OPPORTUNITY: {
    path: opportunityPaths.view,
    label: 'Open opportunity',
    permission: 'crm.opportunity.view',
  },
  CONTACT_PERSON: {
    path: contactPaths.view,
    label: 'Open contact person',
    permission: 'crm.contact.view',
  },
  CUSTOMER: {
    path: customerPaths.view,
    label: 'Open customer',
    permission: 'masters.customer.view',
  },
};

/** "Label: from → to"; an empty side is shown as "empty" (a created record has no "from"). */
function detailText({ label, from, to }: LeadTimelineDetail): string {
  const after = to ?? 'empty';
  return from === null ? `${label}: ${after}` : `${label}: ${from} → ${after}`;
}

/** Opens the event's record and comes back to this lead; hidden without the page's permission. */
function EventLink({ link }: { link: LeadTimelineLink }) {
  const target = LINK_TARGETS[link.type];
  const allowed = usePermission(target.permission);
  const linkBack = useLinkWithReturnTo();
  if (!allowed) return null;
  return (
    <ItemActions>
      <Button variant="outline" size="sm" asChild>
        <Link to={linkBack(target.path(link.id))}>{target.label}</Link>
      </Button>
    </ItemActions>
  );
}

function TimelineEvent({ event }: { event: LeadTimelineEvent }) {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia variant="icon">
        <KindIcon kind={event.kind} />
      </ItemMedia>
      <ItemContent>
        {/* Full text: a history line must not be cut off (the Item defaults clamp it). */}
        <ItemTitle className="line-clamp-none">{event.title}</ItemTitle>
        <ItemDescription>
          by {event.by?.name ?? 'System'} ·{' '}
          <time dateTime={event.at}>{formatDateTime(event.at)}</time>
        </ItemDescription>
        {event.details.map((detail, index) => (
          <ItemDescription key={`${detail.label}-${String(index)}`} className="line-clamp-none">
            {detailText(detail)}
          </ItemDescription>
        ))}
      </ItemContent>
      {event.link !== null && <EventLink link={event.link} />}
    </Item>
  );
}

/**
 * `/crm/leads/:id`: the lead's history, newest first (who did what and when) across the lead, its
 * contact persons, activities and opportunities. The server builds every text and leaves out the
 * events of screens the user cannot view; "Load more" pages back in time.
 */
export function LeadTimelineCard({ leadId }: { leadId: string }) {
  const query = leadTimelineApi.useTimeline(leadId);
  const events = query.data;

  return (
    <Card aria-busy={query.isFetching}>
      <CardHeader>
        <CardTitle>Timeline</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {query.isError && events === undefined ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Could not load the timeline</AlertTitle>
            <AlertDescription>
              {isApiError(query.error) ? query.error.message : UNEXPECTED_ERROR_MESSAGE}
            </AlertDescription>
          </Alert>
        ) : events === undefined ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : events.length === 0 ? (
          <p className="text-muted-foreground">Nothing has happened on this lead yet.</p>
        ) : (
          <ItemGroup>
            {events.map((event) => (
              <TimelineEvent key={event.id} event={event} />
            ))}
          </ItemGroup>
        )}
        {query.isError && (
          <Button
            variant="outline"
            className="self-start"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? 'Trying again…' : 'Try again'}
          </Button>
        )}
        {query.hasNextPage && !query.isError && (
          <Button
            variant="outline"
            className="self-start"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

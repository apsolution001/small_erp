import type {
  LeadTimelineDetail,
  LeadTimelineEvent,
  LeadTimelineEventKind,
  LeadTimelineLink,
  PermissionKey,
} from '@erp/shared';
import { format } from 'date-fns';
import {
  CalendarClock,
  CircleAlert,
  CircleX,
  Contact,
  FileText,
  Kanban,
  Target,
  Trophy,
} from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { useLinkWithReturnTo } from '@/core/navigation/use-return-to';
import { formatDateTime } from '@/core/page/format';
import { usePermission } from '@/core/permissions/use-permission';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { quotationPaths } from '@/modules/sales/quotation/quotation.api';
import { contactPaths } from '../contact/contact.api';
import { followUpPaths } from '../follow-up/follow-up.api';
import { leadTimelineApi } from './lead-timeline.api';

/**
 * The rail icon of an event: its screen (contact person, activity, quotation), the pipeline for a
 * stage move, a trophy for won, a cross for lost, else the lead itself.
 */
function KindIcon({ kind }: { kind: LeadTimelineEventKind }) {
  if (kind.startsWith('CONTACT_PERSON_')) return <Contact aria-hidden />;
  if (kind.startsWith('ACTIVITY_')) return <CalendarClock aria-hidden />;
  if (kind.startsWith('QUOTATION_')) return <FileText aria-hidden />;
  if (kind === 'LEAD_STAGE_CHANGED') return <Kanban aria-hidden />;
  if (kind === 'LEAD_WON') return <Trophy aria-hidden />;
  if (kind === 'LEAD_LOST') return <CircleX aria-hidden />;
  return <Target aria-hidden />;
}

/** Where a link opens, its button text and the permission that page needs. */
const LINK_TARGETS: Record<
  LeadTimelineLink['type'],
  { path: (id: string) => string; label: string; permission: PermissionKey }
> = {
  ACTIVITY: { path: followUpPaths.view, label: 'Open activity', permission: 'crm.followUp.view' },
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
  QUOTATION: {
    path: quotationPaths.view,
    label: 'Open quotation',
    permission: 'sales.quotation.view',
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
    <Button variant="link" size="sm" className="h-auto self-start p-0" asChild>
      <Link to={linkBack(target.path(link.id))}>{target.label}</Link>
    </Button>
  );
}

/** The day an event happened (`23 Dec 2026`), the heading its events are grouped under. */
function dayOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format(date, 'dd MMM yyyy');
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : format(date, 'HH:mm');
}

/** Events in list order (newest first), split into runs of the same day. */
function byDay(
  events: readonly LeadTimelineEvent[],
): { day: string; events: LeadTimelineEvent[] }[] {
  const days: { day: string; events: LeadTimelineEvent[] }[] = [];
  for (const event of events) {
    const day = dayOf(event.at);
    const last = days.at(-1);
    if (last?.day === day) last.events.push(event);
    else days.push({ day, events: [event] });
  }
  return days;
}

/** One point on the line: the kind's icon on the rail, then what happened, who and when. */
function TimelineEvent({ event }: { event: LeadTimelineEvent }) {
  return (
    <li className="relative flex flex-col gap-1 pb-6 pl-8 last:pb-0">
      <span className="absolute top-0 -left-3 flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground [&_svg]:size-3.5">
        <KindIcon kind={event.kind} />
      </span>
      <p className="text-sm font-medium">{event.title}</p>
      <p className="text-sm text-muted-foreground">
        <time dateTime={event.at} title={formatDateTime(event.at)}>
          {timeOf(event.at)}
        </time>{' '}
        · {event.by?.name ?? 'System'}
      </p>
      {event.details.map((detail, index) => (
        <p key={`${detail.label}-${String(index)}`} className="text-sm text-muted-foreground">
          {detailText(detail)}
        </p>
      ))}
      {event.link !== null && <EventLink link={event.link} />}
    </li>
  );
}

/** The vertical timeline: a day heading, then that day's events on one continuous rail. */
function Timeline({ events }: { events: readonly LeadTimelineEvent[] }) {
  return (
    <div className="flex flex-col gap-4">
      {byDay(events).map(({ day, events: dayEvents }) => (
        <section key={day} className="flex flex-col gap-3" aria-label={day}>
          <h3 className="text-xs font-medium text-muted-foreground uppercase">{day}</h3>
          <ol className="ml-3 border-l">
            {dayEvents.map((event) => (
              <TimelineEvent key={event.id} event={event} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * `/crm/leads/:id`: the lead's history, newest first (who did what and when) across the lead, its
 * stage moves (won, lost), contact persons, activities and quotations. The server builds every text
 * and leaves out the events of screens the user cannot view; "Load more" pages back in time.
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
          <Timeline events={events} />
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

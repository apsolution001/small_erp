import { DASHBOARD_WIDGETS, SCREENS, type DashboardWidgetId } from '@erp/shared';
import { ArrowUpRight, GripVertical, X } from 'lucide-react';
import type { ComponentType } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/core/api/api-error';
import { useWidgetData, type WidgetAnswer } from '../dashboard.api';
import { DRAG_CANCEL_CLASS, DRAG_HANDLE_CLASS } from '../dashboard-grid';
import { WIDGET_VIEWS } from '../widgets/widget-views';
import { widgetHref, type WidgetView } from '../widgets/widget-view';
import { CardWidgetBody } from './CardWidgetBody';
import { ChartWidgetBody } from './ChartWidgetBody';
import { ListWidgetBody } from './ListWidgetBody';

function WidgetData({ answer, view }: { answer: WidgetAnswer; view: WidgetView }) {
  if (view.Body) {
    // `answer` was fetched by this view's own id, so it is the data type its Body declares; the
    // id ↔ data link is lost once views are looked up by a runtime id.
    const Body = view.Body as ComponentType<{ data: WidgetAnswer['data'] }>;
    return <Body data={answer.data} />;
  }
  switch (answer.kind) {
    case 'card':
      return <CardWidgetBody data={answer.data} />;
    case 'chart':
      return <ChartWidgetBody data={answer.data} />;
    case 'list':
      return <ListWidgetBody data={answer.data} rowHref={view.rowHref} />;
  }
}

function WidgetBody({ id }: { id: DashboardWidgetId }) {
  const query = useWidgetData(id);
  if (query.isPending) return <Skeleton className="h-full min-h-12 w-full" />;
  if (query.isError) {
    const lostAccess = isApiError(query.error) && query.error.status === 403;
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-muted-foreground">
          {lostAccess ? 'You no longer have access to this widget.' : 'Could not load this widget.'}
        </p>
        {!lostAccess && (
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  return <WidgetData answer={query.data} view={WIDGET_VIEWS[id] as WidgetView} />;
}

/**
 * One widget on the dashboard: a shadcn Card with the widget's title and description, a link to
 * its page, and its data (loading skeleton, error with retry, or the kind's renderer). While the
 * user customizes, the header is the drag handle and the link becomes a Remove button.
 */
export function WidgetFrame({
  id,
  editing,
  onRemove,
}: {
  id: DashboardWidgetId;
  editing: boolean;
  onRemove: (id: DashboardWidgetId) => void;
}) {
  const widget = DASHBOARD_WIDGETS[id];
  const href = widgetHref(WIDGET_VIEWS[id] as WidgetView);
  const screenLabel = SCREENS[widget.screen].label;

  return (
    <Card className="h-full">
      <CardHeader className={editing ? `${DRAG_HANDLE_CLASS} cursor-move` : undefined}>
        <CardTitle className="flex items-center gap-1">
          {editing && <GripVertical aria-hidden className="size-4 text-muted-foreground" />}
          {widget.title}
        </CardTitle>
        <CardDescription>{widget.description}</CardDescription>
        <CardAction>
          {editing ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className={DRAG_CANCEL_CLASS}
              aria-label={`Remove ${widget.title}`}
              onClick={() => {
                onRemove(id);
              }}
            >
              <X />
            </Button>
          ) : (
            href !== null && (
              <Button variant="ghost" size="icon-sm" asChild>
                <Link to={href} aria-label={`Open ${screenLabel}`}>
                  <ArrowUpRight />
                </Link>
              </Button>
            )
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="min-h-0 flex-1">
        <WidgetBody id={id} />
      </CardContent>
    </Card>
  );
}

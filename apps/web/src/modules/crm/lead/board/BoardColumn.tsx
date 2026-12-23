import type { Lead, LeadStage } from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatAmount } from '@/components/document/document-format';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { LeadStageKindBadge } from '../../lead-stage/LeadStageBadge';
import { leadApi } from '../lead.api';
import { summarizeBoardColumn } from './board-column';
import { LeadCard } from './LeadCard';

/**
 * One stage of the board. It loads its own list (`?stageId=X&pageSize=50`), shows the count and the
 * sum of expected values, and "Show more" while the stage has more cards than loaded. Won and Lost
 * columns carry their kind badge.
 */
export function BoardColumn({
  stage,
  stages,
  assignedToId,
  movingId,
  onMove,
}: {
  stage: LeadStage;
  /** Every stage of the company, for the cards' "Move to…". */
  stages: readonly LeadStage[];
  assignedToId: string | null;
  /** The card being moved right now, if any. */
  movingId: string | null;
  onMove: (lead: Lead, stageId: string) => void;
}) {
  const query = leadApi.useBoardColumn(stage.id, assignedToId);
  const summary = query.data === undefined ? null : summarizeBoardColumn(query.data.pages);

  return (
    <Card role="region" aria-label={`${stage.name} stage`} aria-busy={query.isFetching}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {stage.name}
          {summary !== null && <Badge variant="secondary">{summary.total}</Badge>}
          {stage.kind !== 'OPEN' && <LeadStageKindBadge kind={stage.kind} />}
        </CardTitle>
        {summary !== null && (
          <CardDescription>
            {summary.complete
              ? `Value ${formatAmount(summary.loadedValue)}`
              : `Value of ${String(summary.cards.length)} shown: ${formatAmount(summary.loadedValue)}`}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {query.isError && summary === null ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Could not load</AlertTitle>
            <AlertDescription>
              {isApiError(query.error) ? query.error.message : UNEXPECTED_ERROR_MESSAGE}
            </AlertDescription>
          </Alert>
        ) : summary === null ? (
          <>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </>
        ) : summary.cards.length === 0 ? (
          <p className="text-muted-foreground">No leads.</p>
        ) : (
          summary.cards.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              stages={stages}
              moving={movingId === lead.id}
              moveDisabled={movingId !== null}
              onMove={onMove}
            />
          ))
        )}
        {query.isError && (
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? 'Trying again…' : 'Try again'}
          </Button>
        )}
        {query.hasNextPage && !query.isError && (
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

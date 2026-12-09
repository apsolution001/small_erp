import type { Opportunity, OpportunityStage } from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { summarizeBoardColumn } from './board-column';
import { opportunityApi } from './opportunity.api';
import { stageLabel } from './opportunity-display';
import { OpportunityCard } from './OpportunityCard';

/**
 * One stage of the board. It loads its own list (`?stage=X&pageSize=50`), shows the count and the
 * sum of expected values, and "Show more" while the stage has more cards than loaded.
 */
export function BoardColumn({
  stage,
  ownerId,
  movingId,
  onMove,
}: {
  stage: OpportunityStage;
  ownerId: string | null;
  /** The card being moved right now, if any. */
  movingId: string | null;
  onMove: (opportunity: Opportunity, stage: OpportunityStage) => void;
}) {
  const query = opportunityApi.useBoardColumn(stage, ownerId);
  const label = stageLabel(stage);
  const summary = query.data === undefined ? null : summarizeBoardColumn(query.data.pages);

  return (
    <Card role="region" aria-label={`${label} stage`} aria-busy={query.isFetching}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {label}
          {summary !== null && <Badge variant="secondary">{summary.total}</Badge>}
        </CardTitle>
        {summary !== null && (
          <CardDescription>
            {summary.complete
              ? `Value ${summary.loadedValue}`
              : `Value of ${String(summary.cards.length)} shown: ${summary.loadedValue}`}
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
          <p className="text-muted-foreground">No opportunities.</p>
        ) : (
          summary.cards.map((opportunity) => (
            <OpportunityCard
              key={opportunity.id}
              opportunity={opportunity}
              moving={movingId === opportunity.id}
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

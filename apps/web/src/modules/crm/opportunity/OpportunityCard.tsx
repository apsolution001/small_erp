import type { Opportunity, OpportunityStage } from '@erp/shared';
import { Link } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Can } from '@/core/permissions/Can';
import { opportunityPaths } from './opportunity.api';
import { formatDate, partyLabel } from './opportunity-display';
import { MoveStageMenu } from './MoveStageMenu';

/** One card of the pipeline board: title (opens the record), party, value, close date, owner. */
export function OpportunityCard({
  opportunity,
  moving,
  moveDisabled,
  onMove,
}: {
  opportunity: Opportunity;
  /** True while this card is being moved. */
  moving: boolean;
  /** True while any card is being moved (one move at a time). */
  moveDisabled: boolean;
  onMove: (opportunity: Opportunity, stage: OpportunityStage) => void;
}) {
  const closeDate = formatDate(opportunity.expectedCloseDate);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <Link to={opportunityPaths.view(opportunity.id)}>{opportunity.title}</Link>
        </CardTitle>
        <CardDescription>{partyLabel(opportunity) ?? '—'}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Value</dt>
            <dd>{opportunity.expectedValue}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Close</dt>
            <dd>{closeDate ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Owner</dt>
            <dd className="truncate">{opportunity.owner.name}</dd>
          </div>
        </dl>
      </CardContent>
      <Can permission="crm.opportunity.edit">
        <CardContent>
          <MoveStageMenu
            title={opportunity.title}
            stage={opportunity.stage}
            pending={moving}
            disabled={moveDisabled}
            onMove={(stage) => {
              onMove(opportunity, stage);
            }}
          />
        </CardContent>
      </Can>
    </Card>
  );
}

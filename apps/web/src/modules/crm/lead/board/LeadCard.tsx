import type { Lead, LeadStage } from '@erp/shared';
import { Link } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { Can } from '@/core/permissions/Can';
import { leadDisplayName, leadPaths, leadSubtitle } from '../lead.api';
import { MoveStageMenu } from '../MoveStageMenu';

/** One card of the pipeline board: title or person (opens the lead), company, value, assignee. */
export function LeadCard({
  lead,
  stages,
  moving,
  moveDisabled,
  onMove,
}: {
  lead: Lead;
  /** Every stage of the company, for "Move to…". */
  stages: readonly LeadStage[];
  /** True while this card is being moved. */
  moving: boolean;
  /** True while any card is being moved (one move at a time). */
  moveDisabled: boolean;
  onMove: (lead: Lead, stageId: string) => void;
}) {
  const name = leadDisplayName(lead);
  const closeDate = formatDate(lead.expectedCloseDate);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <Link to={leadPaths.view(lead.id)}>{name}</Link>
        </CardTitle>
        <CardDescription>{leadSubtitle(lead) ?? '—'}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Value</dt>
            <dd>{formatAmount(lead.expectedValue)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Close</dt>
            <dd>{closeDate === '' ? '—' : closeDate}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Assigned</dt>
            <dd className="truncate">{lead.assignedTo?.name ?? '—'}</dd>
          </div>
        </dl>
      </CardContent>
      <Can permission="crm.lead.edit">
        <CardContent>
          <MoveStageMenu
            name={name}
            stageId={lead.stage.id}
            stages={stages}
            pending={moving}
            disabled={moveDisabled}
            onMove={(stageId) => {
              onMove(lead, stageId);
            }}
          />
        </CardContent>
      </Can>
    </Card>
  );
}

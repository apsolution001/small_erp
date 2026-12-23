import type { LeadStage } from '@erp/shared';
import { ArrowDown, ArrowUp } from 'lucide-react';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';
import { LeadStageKindBadge } from '@/modules/crm/lead-stage/LeadStageBadge';
import { moveOpenStage, type MoveDirection } from './lead-stage-order';
import { LeadStageActiveButton } from './LeadStageActiveButton';
import { LeadStageNameDialog } from './LeadStageNameDialog';
import { QuotationStageField } from './QuotationStageField';

/** A refused reorder answers a field error on `ids` ("the stages have changed…"): show its text. */
function reorderMessage(error: unknown): string | null {
  const errors = serverFormErrors(error, { fields: ['ids'] });
  return errors.fields.ids ?? errors.form;
}

/** Rename, move up / down and (de)activate of one stage; Won and Lost can only be renamed. */
function StageActions({
  stage,
  stages,
  reorderPending,
  onMove,
}: {
  stage: LeadStage;
  stages: readonly LeadStage[];
  reorderPending: boolean;
  onMove: (ids: string[]) => void;
}) {
  const isOpen = stage.kind === 'OPEN';
  const moveButton = (direction: MoveDirection) => {
    const ids = moveOpenStage(stages, stage.id, direction);
    const label = `Move ${stage.name} ${direction}`;
    return (
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={label}
        title={label}
        disabled={ids === null || reorderPending}
        onClick={() => {
          if (ids !== null) onMove(ids);
        }}
      >
        {direction === 'up' ? <ArrowUp /> : <ArrowDown />}
      </Button>
    );
  };

  return (
    <div className="flex flex-wrap justify-end gap-2">
      {isOpen && moveButton('up')}
      {isOpen && moveButton('down')}
      <LeadStageNameDialog stage={stage} />
      {isOpen && <LeadStageActiveButton stage={stage} />}
    </div>
  );
}

/** The stages table: name, kind, lead count, active state and (with the permission) actions. */
function LeadStagesTable({ stages }: { stages: readonly LeadStage[] }) {
  const canEdit = usePermission('masters.company.edit');
  const reorder = leadStageApi.useReorder();

  return (
    <div className="flex flex-col gap-4">
      <FormAlert message={reorder.isError ? reorderMessage(reorder.error) : null} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stage</TableHead>
            <TableHead>Kind</TableHead>
            <TableHead className="text-right">Leads</TableHead>
            <TableHead>Status</TableHead>
            {canEdit && (
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {stages.map((stage) => (
            <TableRow key={stage.id}>
              <TableCell>{stage.name}</TableCell>
              <TableCell>
                <LeadStageKindBadge kind={stage.kind} />
              </TableCell>
              <TableCell className="text-right">{stage.leadCount}</TableCell>
              <TableCell>
                <ActiveBadge isActive={stage.isActive} />
              </TableCell>
              {canEdit && (
                <TableCell>
                  <StageActions
                    stage={stage}
                    stages={stages}
                    reorderPending={reorder.isPending}
                    onMove={(ids) => {
                      reorder.mutate({ ids });
                    }}
                  />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Company settings → CRM: the company's lead stages in pipeline order (owner, 2026-12-23). Open
 * stages can be added, renamed, reordered and deactivated; Won and Lost are always last and can
 * only be renamed. Below them, the stage a lead moves to when a quotation is created. Everyone who
 * sees the page sees both; changing them needs `masters.company.edit` (the API checks it too).
 */
export function CrmSettingsCard() {
  const query = leadStageApi.useStages();

  return (
    <Card>
      <CardHeader>
        <CardTitle>CRM</CardTitle>
        <CardDescription>
          Lead stages: the steps every lead moves through, in order. Won and Lost always come last.
        </CardDescription>
        <Can permission="masters.company.edit">
          <CardAction>
            <LeadStageNameDialog stage={null} />
          </CardAction>
        </Can>
      </CardHeader>
      <CardContent>
        {query.data !== undefined ? (
          <div className="flex flex-col gap-4">
            <LeadStagesTable stages={query.data} />
            <QuotationStageField stages={query.data} />
          </div>
        ) : query.isError ? (
          <FormAlert message={serverFormErrors(query.error, { fields: [] }).form} />
        ) : (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

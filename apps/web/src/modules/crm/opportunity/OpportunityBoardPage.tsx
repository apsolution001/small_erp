import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { BoardColumn } from './BoardColumn';
import { opportunityApi, opportunityPaths } from './opportunity.api';
import { STAGES } from './opportunity-display';
import { OwnerFilter } from './OwnerFilter';
import { PipelineViewToggle } from './PipelineViewToggle';
import { useOwnerFilter } from './use-owner-filter';

/**
 * `/crm/opportunities/board`: the pipeline as five columns (New → Lost). Each column loads its own
 * list; a card moves with its "Move to…" menu (`PATCH /:id/stage`), then the column it left and
 * the one it joined reload. The owner filter applies to every column.
 */
export function OpportunityBoardPage() {
  const [ownerId, setOwnerId] = useOwnerFilter();
  const move = opportunityApi.useMoveStage();
  const movingId = move.isPending ? move.variables.id : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Opportunities"
        description="Possible deals with leads and customers, from new to won or lost."
        actions={
          <Can permission="crm.opportunity.create">
            <Button asChild>
              <Link to={opportunityPaths.create}>
                <Plus />
                New opportunity
              </Link>
            </Button>
          </Can>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <PipelineViewToggle view="board" ownerId={ownerId} />
        <OwnerFilter ownerId={ownerId} onChange={setOwnerId} />
      </div>
      <FormAlert
        message={move.isError ? serverFormErrors(move.error, { fields: [] }).form : null}
      />
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-5">
        {STAGES.map((stage) => (
          <BoardColumn
            key={stage}
            stage={stage}
            ownerId={ownerId}
            movingId={movingId}
            onMove={(opportunity, to) => {
              move.mutate({ id: opportunity.id, from: opportunity.stage, stage: to });
            }}
          />
        ))}
      </div>
    </div>
  );
}

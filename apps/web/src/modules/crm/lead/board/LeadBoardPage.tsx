import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { Can } from '@/core/permissions/Can';
import { leadStageApi } from '../../lead-stage/lead-stage.api';
import { activeLeadStages } from '../../lead-stage/lead-stage-display';
import { AssigneeFilter } from '../AssigneeFilter';
import { leadApi, leadPaths } from '../lead.api';
import { LeadViewToggle } from '../LeadViewToggle';
import { useUrlFilters } from '../use-url-filters';
import { isUuid } from '../work-list';
import { BoardColumn } from './BoardColumn';

const BOARD_URL_FILTERS = { assignedToId: isUuid };

/**
 * `/crm/leads/board`: the pipeline as one column per ACTIVE stage of the company, in order, Won
 * and Lost last. Each column loads its own list; a card moves with its "Move to…" menu
 * (`PATCH /crm/leads/:id/stage`), then the columns reload. The assignee filter applies to every
 * column and carries over to the list.
 */
export function LeadBoardPage() {
  const stagesQuery = leadStageApi.useStages();
  const stages = stagesQuery.data;
  const urlFilters = useUrlFilters(BOARD_URL_FILTERS);
  const assignedToId = urlFilters.values.assignedToId ?? null;
  const move = leadApi.useMoveStage();
  const movingId = move.isPending ? move.variables.id : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Leads"
        description="Deals with new people and existing customers, from the first call to won or lost."
        actions={
          <Can permission="crm.lead.create">
            <Button asChild>
              <Link to={leadPaths.create}>
                <Plus />
                New lead
              </Link>
            </Button>
          </Can>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <LeadViewToggle view="board" assignedToId={assignedToId} />
        <AssigneeFilter
          assignedToId={assignedToId}
          onChange={(id) => {
            urlFilters.set({ assignedToId: id });
          }}
        />
      </div>
      <FormAlert
        message={move.isError ? serverFormErrors(move.error, { fields: [] }).form : null}
      />
      {stages === undefined ? (
        <PageQueryState query={stagesQuery} backTo={leadPaths.list} backLabel="All leads" />
      ) : (
        // One fixed-width column per stage: the company decides how many there are, so the row
        // scrolls sideways instead of squeezing the cards.
        <div className="grid auto-cols-[18rem] grid-flow-col items-start gap-4 overflow-x-auto">
          {activeLeadStages(stages).map((stage) => (
            <BoardColumn
              key={stage.id}
              stage={stage}
              stages={stages}
              assignedToId={assignedToId}
              movingId={movingId}
              onMove={(lead, stageId) => {
                move.mutate({ id: lead.id, stageId });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

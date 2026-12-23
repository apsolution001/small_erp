import type { Opportunity } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import {
  OPPORTUNITY_LIST,
  opportunityApi,
  opportunityListQuery,
  opportunityPaths,
} from './opportunity.api';
import { formatDate, partyLabel, STAGES, stageLabel } from './opportunity-display';
import { OwnerFilter } from './OwnerFilter';
import { PipelineViewToggle } from './PipelineViewToggle';
import { StageBadge } from './StageBadge';
import { useOwnerFilter } from './use-owner-filter';

const column = dataTableColumnHelper<Opportunity>();
// Column ids are the server's sort names (title, stage, expectedValue, expectedCloseDate).
const COLUMNS = column.columns([
  column.accessor('title', { header: 'Title' }),
  column.accessor((opportunity) => partyLabel(opportunity), {
    id: 'party',
    header: 'Customer / lead',
  }),
  column.accessor('stage', {
    header: 'Stage',
    cell: (info) => <StageBadge stage={info.getValue()} />,
  }),
  column.accessor('expectedValue', { header: 'Expected value', meta: { align: 'end' } }),
  column.accessor('expectedCloseDate', {
    header: 'Expected close',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((opportunity) => opportunity.owner.name, { id: 'owner', header: 'Owner' }),
]);

/** Radix Select has no empty value, so "every stage" is this sentinel (never sent to the API). */
const ALL_STAGES = 'all';

/** The Stage filter, kept in the URL as `?stage=`. */
function StageFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <Select
      value={list.state.filters.stage ?? ALL_STAGES}
      onValueChange={(value) => {
        list.update({ filters: { stage: value === ALL_STAGES ? null : value } });
      }}
    >
      <SelectTrigger aria-label="Stage">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_STAGES}>All stages</SelectItem>
        {STAGES.map((stage) => (
          <SelectItem key={stage} value={stage}>
            {stageLabel(stage)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** `/crm/opportunities`: the pipeline as a list, searched, filtered, sorted and paged on the server. */
export function OpportunityListPage() {
  const list = useListState(OPPORTUNITY_LIST);
  const [ownerId, setOwnerId] = useOwnerFilter();
  const query = opportunityApi.useList(opportunityListQuery(list.state, ownerId));
  const exportExcel = opportunityApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Opportunities"
        description="Possible deals with leads and customers, from new to won or lost."
        actions={
          <>
            <Can permission="crm.opportunity.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(opportunityListQuery(list.state, ownerId, { paging: false }));
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="crm.opportunity.create">
              <Button asChild>
                <Link to={opportunityPaths.create}>
                  <Plus />
                  New opportunity
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <PipelineViewToggle view="list" ownerId={ownerId} />
      <FormAlert
        message={
          exportExcel.isError ? serverFormErrors(exportExcel.error, { fields: [] }).form : null
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(opportunity) => opportunityPaths.view(opportunity.id)}
        searchPlaceholder="Search title, customer or lead…"
        hideStatusFilter
        filters={
          <>
            <StageFilter list={list} />
            <OwnerFilter ownerId={ownerId} onChange={setOwnerId} />
          </>
        }
        emptyMessage={
          ownerId === null ? 'No opportunities yet.' : 'No opportunities for this owner.'
        }
      />
    </div>
  );
}

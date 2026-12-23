import { LEAD_SOURCES, LEAD_STAGE_KINDS, type Lead, type LeadStage } from '@erp/shared';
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
import { formatAmount, formatDate } from '@/components/document/document-format';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { leadStageApi } from '../lead-stage/lead-stage.api';
import { leadStageOptions } from '../lead-stage/lead-stage-display';
import { LeadStageBadge } from '../lead-stage/LeadStageBadge';
import { AssigneeFilter } from './AssigneeFilter';
import { LEAD_LIST, leadApi, leadPaths, leadSourceLabel } from './lead.api';
import { LeadViewToggle } from './LeadViewToggle';
import { ListFilterSelect } from './ListFilterSelect';
import { useUrlFilters, type UrlFilters } from './use-url-filters';
import { isUuid, toWorkListQuery } from './work-list';

const column = dataTableColumnHelper<Lead>();
// Column ids are the server's sort names (personName, companyName, stage, expectedValue,
// expectedCloseDate, createdAt); the others are not sortable.
const COLUMNS = column.columns([
  column.accessor('title', { header: 'Title' }),
  column.accessor('personName', { header: 'Person' }),
  column.accessor('companyName', { header: 'Company' }),
  column.accessor('mobile', { header: 'Mobile' }),
  column.accessor('stage', {
    header: 'Stage',
    cell: (info) => <LeadStageBadge stage={info.getValue()} />,
  }),
  column.accessor('expectedValue', {
    header: 'Expected value',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('expectedCloseDate', {
    header: 'Expected close',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((lead) => lead.customer?.name ?? null, { id: 'customer', header: 'Customer' }),
  column.accessor('source', {
    header: 'Source',
    cell: (info) => leadSourceLabel(info.getValue()),
  }),
  column.accessor((lead) => lead.assignedTo?.name ?? null, {
    id: 'assignedTo',
    header: 'Assigned to',
  }),
  column.accessor('createdAt', {
    header: 'Created',
    cell: (info) => formatDateTime(info.getValue()),
  }),
]);

const STAGE_KIND_OPTIONS = recordOptions(LEAD_STAGE_KINDS);
const SOURCE_OPTIONS = recordOptions(LEAD_SOURCES);

const LEAD_URL_FILTERS = { stageId: isUuid, assignedToId: isUuid };
type LeadUrlFilters = UrlFilters<keyof typeof LEAD_URL_FILTERS>;

/** Radix Select has no empty value, so "every stage" is this sentinel (never sent to the API). */
const ALL_STAGES = 'all';

/** The Stage filter (`?stageId=`): the company's active stages, plus the filtered one if inactive. */
function StageFilter({
  stages,
  urlFilters,
}: {
  stages: readonly LeadStage[];
  urlFilters: LeadUrlFilters;
}) {
  const selectedId = urlFilters.values.stageId;
  const selected = stages.find((stage) => stage.id === selectedId) ?? null;
  return (
    <Select
      value={selected === null ? ALL_STAGES : selected.id}
      onValueChange={(value) => {
        urlFilters.set({ stageId: value === ALL_STAGES ? null : value });
      }}
    >
      <SelectTrigger aria-label="Stage">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_STAGES}>All stages</SelectItem>
        {leadStageOptions(stages, selected).map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function LeadFilters<S extends string>({
  list,
  urlFilters,
}: {
  list: ListController<S>;
  urlFilters: LeadUrlFilters;
}) {
  const stages = leadStageApi.useStages();
  return (
    <>
      <StageFilter stages={stages.data ?? []} urlFilters={urlFilters} />
      <ListFilterSelect
        list={list}
        name="stageKind"
        label="Open, won or lost"
        allLabel="Open, won and lost"
        options={STAGE_KIND_OPTIONS}
      />
      <ListFilterSelect
        list={list}
        name="source"
        label="Source"
        allLabel="All sources"
        options={SOURCE_OPTIONS}
      />
      <AssigneeFilter
        assignedToId={urlFilters.values.assignedToId ?? null}
        onChange={(assignedToId) => {
          urlFilters.set({ assignedToId });
        }}
      />
    </>
  );
}

/**
 * `/crm/leads`: leads (deals), searched, filtered (stage, open / won / lost, source, assignee),
 * sorted and paged; List ⇄ Board switch (the board is `/crm/leads/board`).
 */
export function LeadListPage() {
  const list = useListState(LEAD_LIST);
  const urlFilters = useUrlFilters(LEAD_URL_FILTERS);
  const query = leadApi.useList(toWorkListQuery(list.state, urlFilters.values));
  const exportExcel = leadApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Leads"
        description="Deals with new people and existing customers, from the first call to won or lost."
        actions={
          <>
            <Can permission="crm.lead.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(
                    toWorkListQuery(list.state, urlFilters.values, { paging: false }),
                  );
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="crm.lead.create">
              <Button asChild>
                <Link to={leadPaths.create}>
                  <Plus />
                  New lead
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <LeadViewToggle view="list" assignedToId={urlFilters.values.assignedToId ?? null} />
      <FormAlert
        message={
          exportExcel.isError ? serverFormErrors(exportExcel.error, { fields: [] }).form : null
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(lead) => leadPaths.view(lead.id)}
        searchPlaceholder="Search leads…"
        filters={<LeadFilters list={list} urlFilters={urlFilters} />}
        hideStatusFilter
        emptyMessage="No leads yet."
      />
    </div>
  );
}

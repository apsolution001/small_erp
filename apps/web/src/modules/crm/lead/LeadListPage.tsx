import { LEAD_SOURCES, LEAD_STATUSES, type Lead } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { LEAD_LIST, leadApi, leadPaths, leadSourceLabel } from './lead.api';
import { LeadStatusBadge } from './LeadStatusBadge';
import { ListFilterSelect } from './ListFilterSelect';
import { useUrlFilters, type UrlFilters } from './use-url-filters';
import { userOptions } from './user-options';
import { isUuid, toWorkListQuery } from './work-list';

const column = dataTableColumnHelper<Lead>();
// Column ids are the server's sort names (personName, companyName, status, createdAt).
const COLUMNS = column.columns([
  column.accessor('personName', { header: 'Person' }),
  column.accessor('companyName', { header: 'Company' }),
  column.accessor('mobile', { header: 'Mobile' }),
  column.accessor('source', {
    header: 'Source',
    cell: (info) => leadSourceLabel(info.getValue()),
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => <LeadStatusBadge status={info.getValue()} />,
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

const STATUS_OPTIONS = recordOptions(LEAD_STATUSES);
const SOURCE_OPTIONS = recordOptions(LEAD_SOURCES);

const LEAD_URL_FILTERS = { assignedToId: isUuid };

function LeadFilters<S extends string>({
  list,
  urlFilters,
}: {
  list: ListController<S>;
  urlFilters: UrlFilters<keyof typeof LEAD_URL_FILTERS>;
}) {
  return (
    <>
      <ListFilterSelect
        list={list}
        name="status"
        label="Status"
        allLabel="All statuses"
        options={STATUS_OPTIONS}
      />
      <ListFilterSelect
        list={list}
        name="source"
        label="Source"
        allLabel="All sources"
        options={SOURCE_OPTIONS}
      />
      <div>
        <OptionsCombobox
          source={userOptions}
          value={urlFilters.values.assignedToId ?? null}
          placeholder="Assigned to anyone"
          clearable
          onChange={(id) => {
            urlFilters.set({ assignedToId: id });
          }}
        />
      </div>
    </>
  );
}

/** `/crm/leads`: leads, searched, filtered (status, source, assignee), sorted and paged. */
export function LeadListPage() {
  const list = useListState(LEAD_LIST);
  const urlFilters = useUrlFilters(LEAD_URL_FILTERS);
  const query = leadApi.useList(toWorkListQuery(list.state, urlFilters.values));
  const exportExcel = leadApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Leads"
        description="People and companies who may buy, until they become customers."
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

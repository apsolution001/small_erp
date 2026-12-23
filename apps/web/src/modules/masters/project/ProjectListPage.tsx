import type { Project } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { formatDate } from '@/components/document/document-format';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { customerApi } from '../customer/customer.api';
import { OverdueFilter, ProjectStatusFilter } from './components/ProjectListFilters';
import { ProjectStatusBadge } from './components/ProjectStatusBadge';
import {
  PROJECT_LIST,
  projectApi,
  projectListQuery,
  projectPaths,
  userOptions,
} from './project.api';
import { progressText } from './project-display';
import { useProjectUrlFilters } from './use-project-url-filters';

const column = dataTableColumnHelper<Project>();
// Column ids are the server's sort names (code, name, status, targetEndDate).
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor((project) => project.customer?.name ?? '', {
    id: 'customer',
    header: 'Customer',
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <ProjectStatusBadge status={info.getValue()} isOverdue={info.row.original.isOverdue} />
    ),
  }),
  column.accessor('targetEndDate', {
    header: 'Target end',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((project) => project.owner.name, { id: 'owner', header: 'Owner' }),
  column.accessor((project) => progressText(project), { id: 'progress', header: 'Complete' }),
  column.accessor('isActive', {
    header: 'Active',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/**
 * `/projects`: projects searched, filtered (active, status, customer, owner, overdue), sorted and
 * paged on the server.
 */
export function ProjectListPage() {
  const list = useListState(PROJECT_LIST);
  const urlFilters = useProjectUrlFilters();
  const query = projectApi.useList(projectListQuery(list.state, urlFilters.values));
  const exportExcel = projectApi.useExport();
  // Search, status and the fixed filters are handled by the DataTable; the URL filters here.
  const byUrlFilter = Object.keys(urlFilters.values).length > 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Projects"
        description="Basic project tracking: dates, owner, status and a simple task list."
        actions={
          <>
            <Can permission="projects.project.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(
                    projectListQuery(list.state, urlFilters.values, { paging: false }),
                  );
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="projects.project.create">
              <Button asChild>
                <Link to={projectPaths.create}>
                  <Plus />
                  New project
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
        rowHref={(project) => projectPaths.view(project.id)}
        searchPlaceholder="Search code, name or customer…"
        filters={
          <>
            <ProjectStatusFilter list={list} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="customerId"
              source={customerApi.options}
              placeholder="All customers"
            />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="ownerId"
              source={userOptions}
              placeholder="All owners"
            />
            <OverdueFilter list={list} />
          </>
        }
        emptyMessage={byUrlFilter ? 'No projects match these filters.' : 'No projects yet.'}
      />
    </div>
  );
}

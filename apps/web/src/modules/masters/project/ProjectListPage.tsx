import { type Project } from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { LinkIcon, PlusIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState, type ListState } from '@/components/data-table/list-state';
import { Can } from '@/core/permissions';
import { PageHeader } from '@/core/page/PageHeader';
import { projectApi, PROJECT_LIST, projectPaths } from './project.api';

type ProjectSort = keyof Pick<Project, 'code' | 'name'>;

function columns() {
  const helper = dataTableColumnHelper<Project>();
  return [
    helper.accessor('code', {
      header: 'Code',
      cell: (info) => <LinkIcon className="mr-2 inline size-4" />{info.getValue()},
    }),
    helper.accessor('name', {
      header: 'Name',
    }),
    helper.accessor('status', {
      header: 'Status',
    }),
    helper.accessor('targetEndDate', {
      header: 'Target end date',
    }),
  ];
}

export function ProjectListPage() {
  const qc = useQueryClient();
  const [list, setList] = useListState(PROJECT_LIST);

  const query = projectApi.useList(toListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <PageHeader title="Projects" />
        <Can permission="masters.project.create">
          <Button onClick={() => qc.prefetchInfiniteQuery(projectApi.queryByIdOptions(''))}>
            <PlusIcon className="mr-2 size-4" />
            New project
          </Button>
        </Can>
      </div>
      <Can permission="masters.project.export">
        <Button
          variant="outline"
          onClick={() => projectApi.useExport(toListQuery(list.state))}
        >
          Export
        </Button>
      </Can>
      <DataTable
        columns={columns()}
        data={query.data?.pages.flatMap((p) => p.items) ?? []}
        state={{ pagination: { pageIndex: 0, pageSize: list.state.limit } }}
        loading={query.isLoading}
        rowHref={(row) => projectPaths.view(row.id)}
      />
    </div>
  );
}

function toListQuery(state: ListState) {
  return {
    q: state.search,
    limit: state.limit,
    offset: state.offset,
    sort: state.sort as ProjectSort | undefined,
    dir: state.dir,
  };
}

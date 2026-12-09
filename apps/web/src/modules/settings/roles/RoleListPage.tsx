import type { Role } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { ROLE_LIST, roleApi, rolePaths } from './roles.api';

const column = dataTableColumnHelper<Role>();
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('userCount', { header: 'Users', meta: { align: 'end' } }),
  column.accessor('isDefault', {
    header: 'Default',
    cell: (info) => (info.getValue() ? <Badge variant="secondary">Default</Badge> : null),
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/settings/roles`: the company's roles, searched, sorted and paged on the server. */
export function RoleListPage() {
  const list = useListState(ROLE_LIST);
  const query = roleApi.useList(toListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Roles"
        description="What each role may see and do. Every user has one role."
        actions={
          <Can permission="settings.roles.create">
            <Button asChild>
              <Link to={rolePaths.create}>
                <Plus />
                New role
              </Link>
            </Button>
          </Can>
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(role) => rolePaths.view(role.id)}
        searchPlaceholder="Search role name…"
        emptyMessage="No roles yet."
      />
    </div>
  );
}

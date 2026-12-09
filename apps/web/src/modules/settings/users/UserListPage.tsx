import type { CompanyUser } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { Button } from '@/components/ui/button';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { MustChangePasswordBadge } from './MustChangePasswordBadge';
import { USER_LIST, userPaths, usersApi } from './users.api';

const column = dataTableColumnHelper<CompanyUser>();
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('email', { header: 'Email' }),
  column.accessor('mobile', { header: 'Mobile', cell: (info) => info.getValue() ?? '—' }),
  column.accessor((user) => user.role.name, { id: 'role', header: 'Role' }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
  column.accessor('mustChangePassword', {
    header: 'Password',
    cell: (info) => <MustChangePasswordBadge mustChange={info.getValue()} />,
  }),
]);

/** `/settings/users`: the company's users, searched, sorted and paged on the server. */
export function UserListPage() {
  const list = useListState(USER_LIST);
  const query = usersApi.useList(toListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Users"
        description="People who can log in to this company, and their roles."
        actions={
          <Can permission="settings.users.create">
            <Button asChild>
              <Link to={userPaths.create}>
                <Plus />
                New user
              </Link>
            </Button>
          </Can>
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(user) => userPaths.view(user.id)}
        searchPlaceholder="Search name or email…"
        emptyMessage="No users yet."
      />
    </div>
  );
}

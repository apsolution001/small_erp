import type { TeamMember } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { formatDate } from '@/components/document/document-format';
import { Button } from '@/components/ui/button';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { MustChangePasswordBadge } from '@/modules/settings/users/MustChangePasswordBadge';
import { PLATFORM_PATHS } from '../platform-paths';
import { TEAM_LIST, useTeam } from './team.api';
import { TeamMemberMenu } from './TeamMemberMenu';

const column = dataTableColumnHelper<TeamMember>();
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('email', { header: 'Email' }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
  column.accessor('mustChangePassword', {
    header: 'Password',
    cell: (info) => <MustChangePasswordBadge mustChange={info.getValue()} />,
  }),
  column.accessor('lastLoginAt', {
    header: 'Last login',
    cell: (info) => {
      const value = info.getValue();
      return value === null ? 'Never' : formatDateTime(value);
    },
  }),
  column.accessor('createdAt', {
    header: 'Added on',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.display({
    id: 'actions',
    header: 'Actions',
    cell: (info) => <TeamMemberMenu member={info.row.original} />,
    meta: { align: 'end' },
  }),
]);

/** `/platform/team`: who can log in to this panel. */
export function TeamListPage() {
  const list = useListState(TEAM_LIST);
  const query = useTeam(toListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Team"
        description="Cipherverse people who can log in to this panel. Everyone here can do everything in it."
        actions={
          <Button asChild>
            <Link to={PLATFORM_PATHS.newTeamMember}>
              <Plus />
              Add team member
            </Link>
          </Button>
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        searchPlaceholder="Search name or email…"
        emptyMessage="No team members found."
      />
    </div>
  );
}

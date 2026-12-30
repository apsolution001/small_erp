import { ORGANIZATION_HEALTH, SUBSCRIPTION_STATUSES, type OrganizationListRow } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { formatDate } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { DocumentStatusFilter } from '@/components/document/DocumentListFilters';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { recordOptions } from '@/core/forms/select-options';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import { PLATFORM_PATHS } from '../platform-paths';
import { ExportExcelButton } from '../components/ExportExcelButton';
import { SubscriptionStatusBadge } from '../components/SubscriptionStatusBadge';
import { OrganizationHealthBadge } from './components/OrganizationHealthBadge';
import { ORGANIZATION_LIST, useOrganizations } from './organizations.api';

const HEALTH_OPTIONS = recordOptions(ORGANIZATION_HEALTH);

const column = dataTableColumnHelper<OrganizationListRow>();
// Column ids are the server's sort names (name, createdAt, trialEndsOn, paidUntil, lastUsedAt).
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('createdAt', {
    header: 'Signed up',
    // A timestamp: `formatDate` shows its day in the viewer's time zone.
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => <SubscriptionStatusBadge status={info.getValue()} />,
  }),
  column.accessor('seats', { header: 'Seats', meta: { align: 'end' } }),
  column.accessor('activeUsers', {
    header: 'Active users',
    cell: (info) => `${String(info.getValue())} of ${String(info.row.original.totalUsers)}`,
    meta: { align: 'end' },
  }),
  column.accessor('usersOnline', { header: 'Online now', meta: { align: 'end' } }),
  column.accessor('emailsThisMonth', { header: 'Emails this month', meta: { align: 'end' } }),
  // The last unpaid day: the sign-up trial's, or the free period's for an organization the team
  // created (both stored as `trialEndsOn`).
  column.accessor('trialEndsOn', {
    header: 'Trial / free ends',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('paidUntil', {
    header: 'Paid until',
    cell: (info) => formatDate(info.getValue()) || 'Never paid',
  }),
  column.accessor('lastUsedAt', {
    header: 'Last used',
    cell: (info) => {
      const value = info.getValue();
      return (
        <div className="flex items-center gap-2">
          {value === null ? 'Never' : formatDateTime(value)}
          {info.row.original.health === 'at_risk' && <OrganizationHealthBadge health="at_risk" />}
        </div>
      );
    },
  }),
  column.accessor('lastLoginAt', {
    header: 'Last login',
    cell: (info) => {
      const value = info.getValue();
      return value === null ? 'Never' : formatDateTime(value);
    },
  }),
]);

/**
 * `/platform/organizations`: every organization on SAKH with its subscription status, seats,
 * users and last login. Search by name; filter by status (`?status=grace`)
 * and health (`?health=at_risk`). "Create organization"
 * opens the free-organization form (CreateOrganizationPage).
 */
export function OrganizationListPage() {
  const list = useListState(ORGANIZATION_LIST);
  // The master Active / Inactive filter never reaches the API: `status` is the subscription one.
  const rows = useOrganizations(toDocumentListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Organizations"
        description="Every organization on SAKH. Counts only: their business records stay private."
        actions={
          <>
            <ExportExcelButton
              list="organizations"
              query={toDocumentListQuery(list.state, {}, { paging: false })}
            />
            <Button asChild>
              <Link to={PLATFORM_PATHS.newOrganization}>
                <Plus />
                Create organization
              </Link>
            </Button>
          </>
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        rowHref={(organization) => PLATFORM_PATHS.organization(organization.id)}
        searchPlaceholder="Search organizations…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={SUBSCRIPTION_STATUSES} />
            <ListFilterSelect
              list={list}
              name="health"
              label="Health"
              allLabel="Any health"
              options={HEALTH_OPTIONS}
            />
          </>
        }
        hideStatusFilter
        emptyMessage="No organizations yet."
      />
    </div>
  );
}

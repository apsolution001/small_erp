import type { PlatformDueRow } from '@erp/shared';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { formatDate } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { DocumentStatusFilter } from '@/components/document/DocumentListFilters';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { SubscriptionStatusBadge } from '../components/SubscriptionStatusBadge';
import { formatRupees } from '../platform-format';
import { PLATFORM_PATHS } from '../platform-paths';
import { DUE_LIST, DUE_STATUSES, usePlatformDue } from './due.api';

const column = dataTableColumnHelper<PlatformDueRow>();
// Column ids are the server's sort names (name, dueOn).
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Organization' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => <SubscriptionStatusBadge status={info.getValue()} />,
  }),
  column.accessor('dueOn', {
    header: 'Covered until',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('graceEndsOn', {
    header: 'Grace ends',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('seats', { header: 'Seats', meta: { align: 'end' } }),
  column.accessor('monthlyPrice', {
    header: 'Per month (excl. GST)',
    cell: (info) => formatRupees(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('phone', { header: 'Phone' }),
  column.accessor('email', { header: 'Email' }),
  column.accessor('lastLoginAt', {
    header: 'Last login',
    cell: (info) => {
      const value = info.getValue();
      return value === null ? 'Never' : formatDateTime(value);
    },
  }),
]);

/**
 * `/platform/due`: organizations to call about money: trials and free periods ending in the next
 * 7 days, paid periods ending in the next 7 days, and organizations in grace (7 days after
 * `paidUntil`, then read-only). A row opens the organization, where the payment is recorded.
 */
export function DueListPage() {
  const list = useListState(DUE_LIST);
  // `status` is the subscription status filter, never the master Active / Inactive one.
  const rows = usePlatformDue(toDocumentListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Due"
        description="Trials, free periods and paid periods ending in the next 7 days, and organizations in grace."
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        rowHref={(row) => PLATFORM_PATHS.organization(row.id)}
        searchPlaceholder="Search organizations…"
        filters={<DocumentStatusFilter list={list} labels={DUE_STATUSES} />}
        hideStatusFilter
        emptyMessage="Nothing is due in the next 7 days."
      />
    </div>
  );
}

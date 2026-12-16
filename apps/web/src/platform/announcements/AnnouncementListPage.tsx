import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { DocumentStatusFilter } from '@/components/document/DocumentListFilters';
import { Button } from '@/components/ui/button';
import { recordOptions } from '@/core/forms/select-options';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import {
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_TYPES,
  type PlatformAnnouncementRow,
} from '@erp/shared';
import { ANNOUNCEMENT_LIST, ANNOUNCEMENT_PATHS, useAnnouncements } from './announcements.api';
import { AnnouncementStatusBadge, AnnouncementTypeBadge } from './components/AnnouncementBadges';

const TYPE_OPTIONS = recordOptions(ANNOUNCEMENT_TYPES);

const column = dataTableColumnHelper<PlatformAnnouncementRow>();
// Column ids are the server's sort names (title, startsAt, createdAt).
const COLUMNS = column.columns([
  column.accessor('title', { header: 'Title' }),
  column.accessor('type', {
    header: 'Type',
    cell: (info) => <AnnouncementTypeBadge type={info.getValue()} />,
  }),
  column.accessor('audience', {
    header: 'For',
    cell: (info) =>
      info.getValue() === 'ALL'
        ? 'All organizations'
        : `${String(info.row.original.organizationCount)} organization(s)`,
  }),
  column.accessor('startsAt', {
    header: 'Starts',
    cell: (info) => formatDateTime(info.getValue()),
  }),
  column.accessor('endsAt', {
    header: 'Ends',
    cell: (info) => {
      const value = info.getValue();
      return value === null ? 'No end' : formatDateTime(value);
    },
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => <AnnouncementStatusBadge status={info.getValue()} />,
  }),
]);

/**
 * `/platform/announcements`: every announcement, latest start first. A row opens it (edit, end
 * now, delete a scheduled one). Filters: type and status (scheduled / active / ended); search: title.
 */
export function AnnouncementListPage() {
  const list = useListState(ANNOUNCEMENT_LIST);
  // `status` is the announcement status filter, never the master Active / Inactive one.
  const rows = useAnnouncements(toDocumentListQuery(list.state));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Announcements"
        description="Notices shown at the top of the app for every organization or chosen ones."
        actions={
          <Button asChild>
            <Link to={ANNOUNCEMENT_PATHS.create}>
              <Plus />
              New announcement
            </Link>
          </Button>
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        rowHref={(row) => ANNOUNCEMENT_PATHS.detail(row.id)}
        searchPlaceholder="Search title…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={ANNOUNCEMENT_STATUSES} />
            <ListFilterSelect
              list={list}
              name="type"
              label="Type"
              allLabel="All types"
              options={TYPE_OPTIONS}
            />
          </>
        }
        hideStatusFilter
        emptyMessage="No announcements yet."
      />
    </div>
  );
}

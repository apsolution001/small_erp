import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { ListConfig } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { formatDateTime } from '../page/format';
import { PageHeader } from '../page/PageHeader';
import type { MyAnnouncement } from '@erp/shared';
import { useWhatsNew } from './announcements.api';

/** Newest first, fixed by the API: no sorting, search or filters, only paging. */
const WHATS_NEW_LIST: ListConfig<never> = { sortable: [] };

const column = dataTableColumnHelper<MyAnnouncement>();
const COLUMNS = column.columns([
  column.accessor('startsAt', {
    header: 'Date',
    cell: (info) => formatDateTime(info.getValue()),
  }),
  column.accessor('title', { header: 'Title' }),
  column.accessor('message', {
    header: 'What changed',
    // Plain text from the API, rendered as text (never HTML).
    cell: (info) => <p className="whitespace-pre-line">{info.getValue()}</p>,
  }),
]);

/**
 * `/whats-new` (C2): the Cipherverse team's Update announcements for this organization, current
 * and past, newest first, paged. Open to every signed-in user.
 */
export function WhatsNewPage() {
  const list = useListState(WHATS_NEW_LIST);
  const rows = useWhatsNew({ page: list.state.page, pageSize: list.state.pageSize });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="What's new" description="Updates and improvements to the app." />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        hideSearch
        hideStatusFilter
        emptyMessage="No updates yet."
      />
    </div>
  );
}

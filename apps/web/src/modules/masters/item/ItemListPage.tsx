import { ITEM_TYPES, type Item } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { ImportExcelButton } from '@/core/excel-import/ImportExcelButton';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { Can } from '@/core/permissions/Can';
import { ITEM_LIST, itemApi, itemPaths, itemTypeLabel } from './item.api';

const column = dataTableColumnHelper<Item>();
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('brand', { header: 'Brand', cell: (info) => info.getValue() ?? '—' }),
  column.accessor('partNumber', { header: 'Part number', cell: (info) => info.getValue() ?? '—' }),
  column.accessor('itemType', {
    header: 'Type',
    cell: (info) => itemTypeLabel(info.getValue()),
  }),
  column.accessor((item) => item.uom.code, { id: 'uom', header: 'UOM' }),
  column.accessor('gstRate', {
    header: 'GST %',
    cell: (info) => `${String(info.getValue())}%`,
    meta: { align: 'end' },
  }),
  column.accessor('salePrice', { header: 'Sale price', meta: { align: 'end' } }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** The dropdown's value for "every type" (never sent to the API). */
const ALL_TYPES = 'all';
const TYPE_OPTIONS = recordOptions(ITEM_TYPES);

/** The Type filter (Raw material / Finished good / Scrap), kept in the URL as `?itemType=`. */
function ItemTypeFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <SearchableSelect
      aria-label="Item type"
      width="fit"
      options={[{ value: ALL_TYPES, label: 'All types' }, ...TYPE_OPTIONS]}
      value={list.state.filters.itemType ?? ALL_TYPES}
      onChange={(value) => {
        list.update({ filters: { itemType: value === ALL_TYPES ? null : value } });
      }}
    />
  );
}

/** `/masters/items`: items, searched, filtered by type, sorted and paged on the server. */
export function ItemListPage() {
  const list = useListState(ITEM_LIST);
  const query = itemApi.useList(toListQuery(list.state));
  const exportExcel = itemApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Items"
        description="Raw materials, finished goods and scrap, with their unit, GST rate and prices."
        actions={
          <>
            <Can permission="masters.item.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(toListQuery(list.state, { paging: false }));
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <ImportExcelButton target="item" invalidate={itemApi.keys.all} />
            <Can permission="masters.item.create">
              <Button asChild>
                <Link to={itemPaths.create}>
                  <Plus />
                  New item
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
        rowHref={(item) => itemPaths.view(item.id)}
        searchPlaceholder="Search code, name, part number or barcode…"
        filters={<ItemTypeFilter list={list} />}
        emptyMessage="No items yet."
      />
    </div>
  );
}

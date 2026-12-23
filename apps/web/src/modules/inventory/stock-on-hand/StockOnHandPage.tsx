import { ITEM_TYPES } from '@erp/shared';
import { Download } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { ListController } from '@/components/data-table/use-list-state';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { BinFilter } from '../bin/BinFilter';
import { formatStockQty } from '../report-format';
import { stockLedgerPaths } from '../stock-ledger/stock-ledger.api';
import {
  BELOW_REORDER_ON,
  STOCK_ON_HAND_LIST,
  STOCK_ON_HAND_URL_FILTERS,
  stockOnHandApi,
  withRowIds,
  type StockOnHandRow,
} from './stock-on-hand.api';

const column = dataTableColumnHelper<StockOnHandRow>();
// Column ids are the server's sort names (item, warehouse, bin, qty).
const COLUMNS = column.columns([
  column.accessor((row) => `${row.item.code} — ${row.item.name}`, { id: 'item', header: 'Item' }),
  column.accessor((row) => row.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
  column.accessor((row) => row.bin?.code ?? '', { id: 'bin', header: 'Bin' }),
  column.accessor('qty', {
    header: 'Quantity',
    cell: (info) => formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor('reorderLevel', {
    header: 'Reorder level',
    cell: (info) => formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor('belowReorder', {
    header: 'Reorder',
    // The item's total in ALL warehouses is below its reorder level (not only this row's).
    cell: (info) => (info.getValue() ? <Badge variant="destructive">Below reorder</Badge> : null),
  }),
  column.accessor('maxStockLevel', {
    header: 'Maximum level',
    cell: (info) =>
      Number(info.getValue()) === 0 ? '' : formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor('aboveMaximum', {
    header: 'Maximum',
    // Like "Below reorder": the item's total in ALL warehouses is above its maximum stock level.
    cell: (info) => (info.getValue() ? <Badge variant="secondary">Above maximum</Badge> : null),
  }),
]);

/** The dropdown's value for "every type" (never sent to the API). */
const ALL_TYPES = 'all';
const TYPE_OPTIONS = recordOptions(ITEM_TYPES);

/** The item type filter (`?itemType=RM`), options from the backend's fixed list. */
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

/** "Below reorder only" (`?belowReorder=true`). */
function BelowReorderFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <Field orientation="horizontal" className="w-auto">
      <Checkbox
        id="belowReorder"
        checked={list.state.filters.belowReorder === BELOW_REORDER_ON}
        onCheckedChange={(checked) => {
          list.update({ filters: { belowReorder: checked === true ? BELOW_REORDER_ON : null } });
        }}
      />
      <FieldLabel htmlFor="belowReorder">Below reorder only</FieldLabel>
    </Field>
  );
}

/**
 * `/inventory/stock-on-hand`: the quantity of every item in every warehouse (zero rows are not
 * listed), searched by item, filtered by item type, warehouse and "below reorder". A row opens the
 * Stock Ledger of that item in that warehouse (with `inventory.stockLedger.view`).
 */
export function StockOnHandPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    STOCK_ON_HAND_LIST,
    STOCK_ON_HAND_URL_FILTERS,
  );
  const rows = stockOnHandApi.useReport(query, withRowIds);
  const exportExcel = stockOnHandApi.useExport();
  const canOpenLedger = usePermission('inventory.stockLedger.view');

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Stock on hand"
        description="How much of each item is in each warehouse now."
        actions={
          <Can permission="inventory.stockOnHand.export">
            <Button
              variant="outline"
              disabled={exportExcel.isPending}
              onClick={() => {
                exportExcel.mutate(exportQuery);
              }}
            >
              <Download />
              {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
            </Button>
          </Can>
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
        query={rows}
        rowHref={
          canOpenLedger
            ? (row) => stockLedgerPaths.forItem(row.item.id, row.warehouse.id, row.bin?.id)
            : undefined
        }
        searchPlaceholder="Search items…"
        filters={
          <>
            <ItemTypeFilter list={list} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="warehouseId"
              source={warehouseApi.options}
              placeholder="All warehouses"
            />
            <BinFilter urlFilters={urlFilters} />
            <BelowReorderFilter list={list} />
          </>
        }
        hideStatusFilter
        emptyMessage="No stock yet."
      />
    </div>
  );
}

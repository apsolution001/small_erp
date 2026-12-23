import { Download } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';
import { formatMovementQty, formatStockQty } from '../report-format';
import { stockLedgerPaths } from '../stock-ledger/stock-ledger.api';
import { LOW_STOCK_LIST, lowStockApi, withRowIds, type LowStockRow } from './low-stock.api';

const column = dataTableColumnHelper<LowStockRow>();
// Column ids are the server's sort names (item, shortage).
const COLUMNS = column.columns([
  column.accessor((row) => `${row.item.code} — ${row.item.name}`, { id: 'item', header: 'Item' }),
  column.accessor('totalQty', {
    header: 'Total stock',
    cell: (info) => formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor('reorderLevel', {
    header: 'Reorder level',
    cell: (info) => formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor('shortage', {
    header: 'Shortage',
    cell: (info) => formatStockQty(info.getValue(), info.row.original.item),
    meta: { align: 'end' },
  }),
  column.accessor(
    ({ defaultSupplier }) =>
      defaultSupplier === null ? '—' : `${defaultSupplier.code} — ${defaultSupplier.name}`,
    { id: 'defaultSupplier', header: 'Default supplier' },
  ),
  column.accessor('leadTimeDays', {
    header: 'Delivery days',
    // 0 = not set on the item.
    cell: (info) => (info.getValue() === 0 ? '—' : String(info.getValue())),
    meta: { align: 'end' },
  }),
  column.accessor('minOrderQty', {
    header: 'Minimum order',
    // 0 = the item has no minimum.
    cell: (info) => formatMovementQty(info.getValue(), info.row.original.item) || '—',
    meta: { align: 'end' },
  }),
]);

/**
 * `/inventory/low-stock`: active items whose stock across all warehouses is below their reorder
 * level, with the shortage, the usual supplier, its delivery days and the minimum order. A row opens
 * that item's Stock Ledger (with `inventory.stockLedger.view`).
 */
export function LowStockPage() {
  const list = useListState(LOW_STOCK_LIST);
  const query = useMemo(() => toDocumentListQuery(list.state), [list.state]);
  const exportQuery = useMemo(
    () => toDocumentListQuery(list.state, {}, { paging: false }),
    [list.state],
  );
  const rows = lowStockApi.useReport(query, withRowIds);
  const exportExcel = lowStockApi.useExport();
  const canOpenLedger = usePermission('inventory.stockLedger.view');

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Low stock"
        description="Items whose stock in all warehouses together is below their reorder level."
        actions={
          <Can permission="inventory.lowStock.export">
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
        rowHref={canOpenLedger ? (row) => stockLedgerPaths.forItem(row.item.id) : undefined}
        searchPlaceholder="Search items…"
        hideStatusFilter
        emptyMessage="No item is below its reorder level."
      />
    </div>
  );
}

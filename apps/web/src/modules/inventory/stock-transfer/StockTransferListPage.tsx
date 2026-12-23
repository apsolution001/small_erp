import { DOCUMENT_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import {
  DateRangeFilter,
  DocumentStatusFilter,
  UrlFilterCombobox,
} from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import {
  STOCK_TRANSFER_LIST,
  STOCK_TRANSFER_URL_FILTERS,
  stockTransferApi,
  stockTransferPaths,
  type StockTransferRow,
} from './stock-transfer.api';

const column = dataTableColumnHelper<StockTransferRow>();
// Column ids are the server's sort names (number, documentDate).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((transfer) => transfer.fromWarehouse.name, {
    id: 'fromWarehouse',
    header: 'From',
  }),
  column.accessor((transfer) => transfer.toWarehouse.name, {
    id: 'toWarehouse',
    header: 'To',
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={DOCUMENT_STATUSES}
        kinds={POSTABLE_STATUS_KINDS}
      />
    ),
  }),
]);

/**
 * `/inventory/stock-transfers`: stock transfers, filtered by status, FROM and TO warehouse and
 * date, sorted and paged.
 */
export function StockTransferListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    STOCK_TRANSFER_LIST,
    STOCK_TRANSFER_URL_FILTERS,
  );
  const rows = stockTransferApi.useList(query);
  const exportExcel = stockTransferApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Stock transfers"
        description="Stock moved from one warehouse to another."
        actions={
          <>
            <Can permission="inventory.stockTransfer.export">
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
            <Can permission="inventory.stockTransfer.create">
              <Button asChild>
                <Link to={stockTransferPaths.create}>
                  <Plus />
                  New stock transfer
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
        query={rows}
        rowHref={(transfer) => stockTransferPaths.view(transfer.id)}
        searchPlaceholder="Search stock transfers…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="fromWarehouseId"
              source={warehouseApi.options}
              placeholder="From: all warehouses"
            />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="toWarehouseId"
              source={warehouseApi.options}
              placeholder="To: all warehouses"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No stock transfers yet."
      />
    </div>
  );
}

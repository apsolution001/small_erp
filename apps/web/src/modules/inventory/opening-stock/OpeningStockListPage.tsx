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
import { ImportExcelButton } from '@/core/excel-import/ImportExcelButton';
import { Can } from '@/core/permissions/Can';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import {
  OPENING_STOCK_LIST,
  OPENING_STOCK_URL_FILTERS,
  openingStockApi,
  openingStockPaths,
  type OpeningStockRow,
} from './opening-stock.api';

const column = dataTableColumnHelper<OpeningStockRow>();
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
  column.accessor((document) => document.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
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

/** `/inventory/opening-stock`: opening stock documents, filtered by status, warehouse and date. */
export function OpeningStockListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    OPENING_STOCK_LIST,
    OPENING_STOCK_URL_FILTERS,
  );
  const rows = openingStockApi.useList(query);
  const exportExcel = openingStockApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Opening stock"
        description="The stock each item starts with in a warehouse, entered once before other stock movements."
        actions={
          <>
            <Can permission="inventory.openingStock.export">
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
            {/* The import creates and posts documents, so it needs both rights too. */}
            <Can permission="inventory.openingStock.create">
              <Can permission="inventory.openingStock.post">
                <ImportExcelButton target="openingStock" invalidate={['inventory']} />
              </Can>
            </Can>
            <Can permission="inventory.openingStock.create">
              <Button asChild>
                <Link to={openingStockPaths.create}>
                  <Plus />
                  New opening stock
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
        rowHref={(document) => openingStockPaths.view(document.id)}
        searchPlaceholder="Search opening stock…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="warehouseId"
              source={warehouseApi.options}
              placeholder="All warehouses"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No opening stock yet."
      />
    </div>
  );
}

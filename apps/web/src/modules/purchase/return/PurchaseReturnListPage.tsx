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
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import {
  PURCHASE_RETURN_LIST,
  PURCHASE_RETURN_URL_FILTERS,
  purchaseReturnApi,
  purchaseReturnPaths,
  type PurchaseReturnRow,
} from './return.api';

const column = dataTableColumnHelper<PurchaseReturnRow>();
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
  column.accessor((row) => row.supplier.name, { id: 'supplier', header: 'Supplier' }),
  column.accessor((row) => row.goodsReceipt.number, { id: 'goodsReceipt', header: 'GRN no.' }),
  column.accessor((row) => row.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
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

/** `/purchase/returns`: goods sent back to suppliers, filtered by status, supplier and date. */
export function PurchaseReturnListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PURCHASE_RETURN_LIST,
    PURCHASE_RETURN_URL_FILTERS,
  );
  const rows = purchaseReturnApi.useList(query);
  const exportExcel = purchaseReturnApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Purchase returns"
        description="Goods sent back to suppliers from a goods receipt."
        actions={
          <>
            <Can permission="purchase.return.export">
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
            <Can permission="purchase.return.create">
              <Button asChild>
                <Link to={purchaseReturnPaths.create}>
                  <Plus />
                  New purchase return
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
        rowHref={(row) => purchaseReturnPaths.view(row.id)}
        searchPlaceholder="Search purchase returns…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="supplierId"
              source={supplierApi.options}
              placeholder="All suppliers"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No purchase returns yet."
      />
    </div>
  );
}

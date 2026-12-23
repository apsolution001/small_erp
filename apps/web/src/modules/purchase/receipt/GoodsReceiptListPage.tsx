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
  GOODS_RECEIPT_LIST,
  GOODS_RECEIPT_URL_FILTERS,
  goodsReceiptApi,
  goodsReceiptPaths,
  type GoodsReceiptRow,
} from './receipt.api';

const column = dataTableColumnHelper<GoodsReceiptRow>();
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
  column.accessor((receipt) => receipt.supplier.name, { id: 'supplier', header: 'Supplier' }),
  column.accessor((receipt) => receipt.purchaseOrder?.number ?? null, {
    id: 'purchaseOrder',
    header: 'PO no.',
  }),
  column.accessor((receipt) => receipt.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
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
 * `/purchase/receipts`: goods receipts, filtered by status, supplier and date (and by PO from a
 * PO's "Goods receipts" link, `?purchaseOrderId=`), sorted and paged.
 */
export function GoodsReceiptListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    GOODS_RECEIPT_LIST,
    GOODS_RECEIPT_URL_FILTERS,
  );
  const rows = goodsReceiptApi.useList(query);
  const exportExcel = goodsReceiptApi.useExport();
  const forOrder = urlFilters.values.purchaseOrderId !== undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Goods receipts (GRN)"
        description="Goods received from suppliers into a warehouse."
        actions={
          <>
            <Can permission="purchase.receipt.export">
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
            <Can permission="purchase.receipt.create">
              <Button asChild>
                <Link to={goodsReceiptPaths.create}>
                  <Plus />
                  New goods receipt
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
        rowHref={(receipt) => goodsReceiptPaths.view(receipt.id)}
        searchPlaceholder="Search goods receipts…"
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
            {forOrder && (
              <Button
                variant="outline"
                onClick={() => {
                  urlFilters.set({ purchaseOrderId: null });
                }}
              >
                Show receipts of every PO
              </Button>
            )}
          </>
        }
        hideStatusFilter
        emptyMessage="No goods receipts yet."
      />
    </div>
  );
}

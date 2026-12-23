import { PURCHASE_ORDER_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatAmount, formatDate } from '@/components/document/document-format';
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
  PURCHASE_ORDER_LIST,
  PURCHASE_ORDER_STATUS_KINDS,
  PURCHASE_ORDER_URL_FILTERS,
  purchaseOrderApi,
  purchaseOrderPaths,
  type PurchaseOrderRow,
} from './order.api';

const column = dataTableColumnHelper<PurchaseOrderRow>();
// Column ids are the server's sort names (number, documentDate, grandTotal).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((order) => order.supplier.name, { id: 'supplier', header: 'Supplier' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={PURCHASE_ORDER_STATUSES}
        kinds={PURCHASE_ORDER_STATUS_KINDS}
      />
    ),
  }),
  column.accessor('grandTotal', {
    header: 'Grand total',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
]);

/** `/purchase/orders`: purchase orders, filtered by status, supplier and date, sorted and paged. */
export function PurchaseOrderListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PURCHASE_ORDER_LIST,
    PURCHASE_ORDER_URL_FILTERS,
  );
  const rows = purchaseOrderApi.useList(query);
  const exportExcel = purchaseOrderApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Purchase orders"
        description="What you have ordered from suppliers, and how much has arrived."
        actions={
          <>
            <Can permission="purchase.order.export">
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
            <Can permission="purchase.order.create">
              <Button asChild>
                <Link to={purchaseOrderPaths.create}>
                  <Plus />
                  New purchase order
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
        rowHref={(order) => purchaseOrderPaths.view(order.id)}
        searchPlaceholder="Search purchase orders…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={PURCHASE_ORDER_STATUSES} />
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
        emptyMessage="No purchase orders yet."
      />
    </div>
  );
}

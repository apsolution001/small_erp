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
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  DELIVERY_CHALLAN_LIST,
  DELIVERY_CHALLAN_URL_FILTERS,
  deliveryChallanApi,
  deliveryChallanPaths,
  type DeliveryChallanRow,
} from './delivery-challan.api';

const column = dataTableColumnHelper<DeliveryChallanRow>();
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
  column.accessor((challan) => challan.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor((challan) => challan.salesOrder?.number ?? null, {
    id: 'salesOrder',
    header: 'SO no.',
  }),
  column.accessor((challan) => challan.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
  column.accessor('vehicleNo', { header: 'Vehicle no.' }),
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
 * `/sales/delivery-challans`: delivery challans, filtered by status, customer and date (and by SO
 * from an SO's "Delivery challans" link, `?salesOrderId=`), sorted and paged.
 */
export function DeliveryChallanListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    DELIVERY_CHALLAN_LIST,
    DELIVERY_CHALLAN_URL_FILTERS,
  );
  const rows = deliveryChallanApi.useList(query);
  const exportExcel = deliveryChallanApi.useExport();
  const forOrder = urlFilters.values.salesOrderId !== undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Delivery challans"
        description="Goods sent to customers out of a warehouse."
        actions={
          <>
            <Can permission="sales.deliveryChallan.export">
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
            <Can permission="sales.deliveryChallan.create">
              <Button asChild>
                <Link to={deliveryChallanPaths.create}>
                  <Plus />
                  New delivery challan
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
        rowHref={(challan) => deliveryChallanPaths.view(challan.id)}
        searchPlaceholder="Search delivery challans…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="customerId"
              source={customerApi.options}
              placeholder="All customers"
            />
            <DateRangeFilter urlFilters={urlFilters} />
            {forOrder && (
              <Button
                variant="outline"
                onClick={() => {
                  urlFilters.set({ salesOrderId: null });
                }}
              >
                Show challans of every SO
              </Button>
            )}
          </>
        }
        hideStatusFilter
        emptyMessage="No delivery challans yet."
      />
    </div>
  );
}

import { QUOTATION_STATUSES } from '@erp/shared';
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
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  QUOTATION_LIST,
  QUOTATION_STATUS_KINDS,
  QUOTATION_URL_FILTERS,
  quotationApi,
  quotationPaths,
  type QuotationRow,
} from './quotation.api';

const column = dataTableColumnHelper<QuotationRow>();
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
  column.accessor((quotation) => quotation.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor('validUntil', {
    header: 'Valid until',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={QUOTATION_STATUSES}
        kinds={QUOTATION_STATUS_KINDS}
      />
    ),
  }),
  column.accessor('grandTotal', {
    header: 'Grand total',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
]);

/** `/sales/quotations`: quotations, filtered by status, customer and date, sorted and paged. */
export function QuotationListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    QUOTATION_LIST,
    QUOTATION_URL_FILTERS,
  );
  const rows = quotationApi.useList(query);
  const exportExcel = quotationApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Quotations"
        description="Prices offered to customers. A quotation never moves stock."
        actions={
          <>
            <Can permission="sales.quotation.export">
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
            <Can permission="sales.quotation.create">
              <Button asChild>
                <Link to={quotationPaths.create}>
                  <Plus />
                  New quotation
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
        rowHref={(quotation) => quotationPaths.view(quotation.id)}
        searchPlaceholder="Search quotations…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={QUOTATION_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="customerId"
              source={customerApi.options}
              placeholder="All customers"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No quotations yet."
      />
    </div>
  );
}

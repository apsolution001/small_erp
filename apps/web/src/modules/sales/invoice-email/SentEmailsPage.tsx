import {
  INVOICE_EMAIL_FAILURES,
  INVOICE_EMAIL_KINDS,
  INVOICE_EMAIL_STATUSES,
  type InvoiceEmail,
  type InvoiceEmailStatus,
} from '@erp/shared';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { DocumentStatusKind } from '@/components/document/document-status';
import { DateRangeFilter, DocumentStatusFilter } from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { recordOptions } from '@/core/forms/select-options';
import { SearchableSelect } from '@/core/options/SearchableSelect';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { salesInvoicePaths } from '../sales-invoice/sales-invoice.api';
import { SENT_EMAILS_LIST, SENT_EMAILS_URL_FILTERS, useInvoiceEmails } from './invoice-email.api';

const STATUS_KINDS = {
  PENDING: 'draft',
  SENT: 'done',
  FAILED: 'cancelled',
} as const satisfies Record<InvoiceEmailStatus, DocumentStatusKind>;

/** The filter's value for "every kind" (never sent to the API). */
const ALL_KINDS = 'all';
const KIND_OPTIONS = [
  { value: ALL_KINDS, label: 'All emails' },
  ...recordOptions(INVOICE_EMAIL_KINDS),
];

/** When it was sent, or why it was not. */
function resultText({ failure, sentAt }: InvoiceEmail): string {
  if (failure !== null) return INVOICE_EMAIL_FAILURES[failure];
  return sentAt === null ? '' : `Sent ${formatDateTime(sentAt)}`;
}

const column = dataTableColumnHelper<InvoiceEmail>();

/** The `createdAt` id is the server's sort name. */
const COLUMNS = column.columns([
  column.accessor('createdAt', {
    header: 'Date',
    cell: (info) => formatDateTime(info.getValue()),
  }),
  column.accessor((row) => INVOICE_EMAIL_KINDS[row.kind], { id: 'kind', header: 'Email' }),
  column.accessor((row) => row.invoice.number, {
    id: 'invoice',
    header: 'Invoice',
    cell: (info) => (
      <Link
        className="underline underline-offset-4"
        to={salesInvoicePaths.view(info.row.original.invoice.id)}
      >
        {info.getValue()}
      </Link>
    ),
  }),
  column.accessor('customerName', { header: 'Customer' }),
  column.accessor('toEmail', { header: 'Sent to' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={INVOICE_EMAIL_STATUSES}
        kinds={STATUS_KINDS}
      />
    ),
  }),
  column.accessor(resultText, { id: 'result', header: 'Result' }),
  column.accessor('sentBy', { header: 'Sent by' }),
]);

/** `/sent-emails`: every invoice and payment reminder the company emailed, newest first, sent or not. */
export function SentEmailsPage() {
  const { list, urlFilters, query } = useDocumentList(SENT_EMAILS_LIST, SENT_EMAILS_URL_FILTERS);
  const emails = useInvoiceEmails(query);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Sent emails"
        description="Invoices and payment reminders emailed to customers."
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={emails}
        searchPlaceholder="Search invoice, customer or email…"
        hideStatusFilter
        filters={
          <>
            <DocumentStatusFilter list={list} labels={INVOICE_EMAIL_STATUSES} />
            <SearchableSelect
              aria-label="Email"
              width="fit"
              options={KIND_OPTIONS}
              value={urlFilters.values.kind ?? ALL_KINDS}
              onChange={(kind) => {
                urlFilters.set({ kind: kind === ALL_KINDS ? null : kind });
              }}
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        emptyMessage="No emails sent yet. Open a posted sales invoice and choose Send email."
      />
    </div>
  );
}

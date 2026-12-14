import type { GstTdsSection, GstTdsSummary } from '@erp/shared';
import { Download } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount, formatDate, todayIso } from '@/components/document/document-format';
import { DateRangeFilter } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { Can } from '@/core/permissions/Can';
import { defaultPeriod, GST_TDS_URL_FILTERS, gstTdsApi } from './gst-tds.api';

const NO_SORT = { sortable: [] as const };

/** `2026-11` → `Nov 2026`. */
function monthLabel(month: string): string {
  return formatDate(`${month}-01`).slice(3);
}

function GstTable({
  gst,
  documents,
  empty,
}: {
  gst: GstTdsSummary['gst'];
  /** "Bills" / "Invoices". */
  documents: string;
  empty: string;
}) {
  if (gst.months.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">{documents}</TableHead>
            <TableHead className="text-right">Taxable</TableHead>
            <TableHead className="text-right">CGST</TableHead>
            <TableHead className="text-right">SGST</TableHead>
            <TableHead className="text-right">IGST</TableHead>
            <TableHead className="text-right">Total GST</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {gst.months.map((row) => (
            <TableRow key={row.month}>
              <TableCell>{monthLabel(row.month)}</TableCell>
              <TableCell className="text-right">{row.billCount}</TableCell>
              <TableCell className="text-right">{formatAmount(row.taxable)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.cgst)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.sgst)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.igst)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.totalTax)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right">{gst.totals.billCount}</TableCell>
            <TableCell className="text-right">{formatAmount(gst.totals.taxable)}</TableCell>
            <TableCell className="text-right">{formatAmount(gst.totals.cgst)}</TableCell>
            <TableCell className="text-right">{formatAmount(gst.totals.sgst)}</TableCell>
            <TableCell className="text-right">{formatAmount(gst.totals.igst)}</TableCell>
            <TableCell className="text-right">{formatAmount(gst.totals.totalTax)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function TdsTable({ tds }: { tds: GstTdsSummary['tds'] }) {
  if (tds.rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No TDS deducted in this period.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead>Supplier</TableHead>
            <TableHead className="text-right">Payments</TableHead>
            <TableHead className="text-right">Paid</TableHead>
            <TableHead className="text-right">TDS</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tds.rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{monthLabel(row.month)}</TableCell>
              <TableCell>{`${row.supplier.code} — ${row.supplier.name}`}</TableCell>
              <TableCell className="text-right">{row.paymentCount}</TableCell>
              <TableCell className="text-right">{formatAmount(row.paid)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.tds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3}>Total</TableCell>
            <TableCell className="text-right">{formatAmount(tds.totals.paid)}</TableCell>
            <TableCell className="text-right">{formatAmount(tds.totals.tds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function CustomerTdsTable({ tds }: { tds: GstTdsSummary['customerTds'] }) {
  if (tds.rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No TDS deducted by customers in this period.</p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead className="text-right">Receipts</TableHead>
            <TableHead className="text-right">Received</TableHead>
            <TableHead className="text-right">TDS</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tds.rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{monthLabel(row.month)}</TableCell>
              <TableCell>{`${row.customer.code} — ${row.customer.name}`}</TableCell>
              <TableCell className="text-right">{row.receiptCount}</TableCell>
              <TableCell className="text-right">{formatAmount(row.received)}</TableCell>
              <TableCell className="text-right">{formatAmount(row.tds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3}>Total</TableCell>
            <TableCell className="text-right">{formatAmount(tds.totals.received)}</TableCell>
            <TableCell className="text-right">{formatAmount(tds.totals.tds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

/**
 * `/accounts/gst-tds?dateFrom=&dateTo=`: output GST from posted sales invoices and input GST from
 * posted purchase bills per month, TDS customers deducted on posted receipts per customer per month
 * and TDS deducted on posted payments per supplier per month, with the company's GSTIN and TAN. The
 * current financial year until other dates are picked. Calculation only — no filing.
 */
export function GstTdsPage() {
  const { urlFilters } = useDocumentList(NO_SORT, GST_TDS_URL_FILTERS);
  const fallback = useMemo(() => defaultPeriod(todayIso()), []);
  const period = {
    dateFrom: urlFilters.values.dateFrom ?? fallback.dateFrom,
    dateTo: urlFilters.values.dateTo ?? fallback.dateTo,
  };
  const report = gstTdsApi.useReport(period);
  const exportCsv = gstTdsApi.useExport();
  const answer = report.data;

  const exportButton = (section: GstTdsSection, label: string) => (
    <Button
      variant="outline"
      disabled={exportCsv.isPending}
      onClick={() => {
        exportCsv.mutate({ ...period, section });
      }}
    >
      <Download />
      {label}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="GST & TDS summary"
        description="Output GST on sales invoices, input GST on purchase bills, and TDS on receipts and payments, month by month. For your records; nothing is filed."
        actions={
          <Can permission="accounts.gstTds.export">
            {exportButton('outputGst', 'Output GST CSV')}
            {exportButton('gst', 'Input GST CSV')}
            {exportButton('customerTds', 'Customer TDS CSV')}
            {exportButton('tds', 'TDS CSV')}
          </Can>
        }
      />
      <FormAlert
        message={exportCsv.isError ? serverFormErrors(exportCsv.error, { fields: [] }).form : null}
      />
      <div className="flex flex-wrap items-center gap-2">
        <DateRangeFilter urlFilters={urlFilters} />
      </div>
      {answer === undefined ? (
        <PageQueryState query={report} backTo="/" backLabel="Dashboard" />
      ) : (
        <>
          <Card>
            <CardContent>
              <DetailList>
                <DetailItem label="Company">{answer.company.name}</DetailItem>
                <DetailItem label="GSTIN">{answer.company.gstin}</DetailItem>
                <DetailItem label="TAN">
                  {answer.company.tan ?? 'Not set (Company settings)'}
                </DetailItem>
                <DetailItem label="Period">
                  {`${formatDate(answer.dateFrom)} to ${formatDate(answer.dateTo)}`}
                </DetailItem>
              </DetailList>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Output GST (sales invoices)</CardTitle>
            </CardHeader>
            <CardContent>
              <GstTable
                gst={answer.outputGst}
                documents="Invoices"
                empty="No posted sales invoices in this period."
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Input GST (purchase bills)</CardTitle>
            </CardHeader>
            <CardContent>
              <GstTable
                gst={answer.gst}
                documents="Bills"
                empty="No posted purchase bills in this period."
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>TDS deducted (payments)</CardTitle>
            </CardHeader>
            <CardContent>
              <TdsTable tds={answer.tds} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>TDS deducted by customers (receipts)</CardTitle>
            </CardHeader>
            <CardContent>
              <CustomerTdsTable tds={answer.customerTds} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

import { QUOTATION_STATUSES, type Quotation } from '@erp/shared';
import { ClipboardList } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { savedDiscountTotals } from '@/components/document/document-line-units';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { EnteredQuantity, EnteredRate } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { leadPaths } from '@/modules/crm/lead/lead.api';
import { openSalesOrderLabel, salesOrderPaths } from '../sales-order/sales-order.api';
import { useSalesPosting } from '../use-sales-posting';
import {
  canOrderFrom,
  QUOTATION_STATUS_KINDS,
  quotationApi,
  quotationPaths,
} from './quotation.api';

/** The CRM lead (deal) of the quotation, "title — person", linked for users who may open it. */
function LeadLink({ lead }: { lead: NonNullable<Quotation['lead']> }) {
  const label = lead.title === null ? lead.personName : `${lead.title} — ${lead.personName}`;
  return (
    <Can permission="crm.lead.view" fallback={label}>
      <Link className="underline" to={leadPaths.view(lead.id)}>
        {label}
      </Link>
    </Can>
  );
}

/**
 * One quotation makes one sales order: a link to the order it has (for users who may open it),
 * else "Create sales order" while it is sent.
 */
function SalesOrderButton({ quotation }: { quotation: Quotation }) {
  if (quotation.salesOrder !== null) {
    return (
      <Can permission="sales.order.view">
        <Button variant="outline" asChild>
          <Link to={salesOrderPaths.view(quotation.salesOrder.id)}>
            <ClipboardList />
            {openSalesOrderLabel(quotation.salesOrder)}
          </Link>
        </Button>
      </Can>
    );
  }
  if (!canOrderFrom(quotation.status)) return null;
  return (
    <Can permission="sales.order.create">
      <Button variant="outline" asChild>
        <Link to={salesOrderPaths.createFromQuotation(quotation.id)}>
          <ClipboardList />
          Create sales order
        </Link>
      </Button>
    </Can>
  );
}

/**
 * `/sales/quotations/:id`: one quotation with its lines, the server's totals, the life-cycle
 * actions per permission, and its sales order (open it, or create it while the quotation is sent).
 */
export function QuotationViewPage() {
  const id = useRecordId();
  const query = quotationApi.useRecord(id);
  const remove = quotationApi.useDelete(id ?? '');
  const post = quotationApi.usePost(id ?? '');
  const cancel = quotationApi.useCancel(id ?? '');
  const { quotationPostingRequired } = useSalesPosting();

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={quotationPaths.list}
        backLabel="All quotations"
      />
    );
  }
  const quotation = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={quotation.number ?? 'Draft quotation'}
        description={quotation.customer.name}
        badges={
          <DocumentStatusBadge
            status={quotation.status}
            labels={QUOTATION_STATUSES}
            kinds={QUOTATION_STATUS_KINDS}
          />
        }
        actions={
          <>
            <SalesOrderButton quotation={quotation} />
            <DocumentActions
              screen="sales.quotation"
              kind={QUOTATION_STATUS_KINDS[quotation.status]}
              entity="quotation"
              number={quotation.number}
              editTo={quotationPaths.edit(quotation.id)}
              listTo={quotationPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect="It is then marked as sent to the customer."
              editPosted={quotation.editable}
              postedEditNote={
                quotationPostingRequired
                  ? undefined
                  : 'You can still edit it until a sales order uses it.'
              }
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Customer">{`${quotation.customer.code} — ${quotation.customer.name}`}</DetailItem>
            <DetailItem label="Number">{quotation.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(quotation.documentDate)}</DetailItem>
            <DetailItem label="Valid until">{formatDate(quotation.validUntil)}</DetailItem>
            <DetailItem label="Payment term">{quotation.paymentTerm?.name}</DetailItem>
            <DetailItem label="Lead">
              {quotation.lead === null ? null : <LeadLink lead={quotation.lead} />}
            </DetailItem>
            <DetailItem label="Notes">{quotation.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(quotation.createdAt)}</DetailItem>
            {quotation.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(quotation.postedAt)}</DetailItem>
            )}
            {quotation.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(quotation.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <QuotationLines quotation={quotation} />
          <DocumentTotals
            totals={quotation}
            taxMode={quotation.taxMode}
            discount={savedDiscountTotals(quotation.lines)}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function QuotationLines({ quotation }: { quotation: Quotation }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Discount %</TableHead>
            <TableHead className="text-right">GST %</TableHead>
            <TableHead className="text-right">Taxable</TableHead>
            <TableHead className="text-right">Amount incl. GST</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {quotation.lines.map((line) => (
            <TableRow key={line.id}>
              <TableCell>{line.lineNo}</TableCell>
              <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
              <TableCell className="text-right">
                <EnteredQuantity line={line} />
              </TableCell>
              <TableCell className="text-right">
                <EnteredRate line={line} />
              </TableCell>
              <TableCell className="text-right">{line.discountPct}</TableCell>
              <TableCell className="text-right">{`${String(line.gstRate)}%`}</TableCell>
              <TableCell className="text-right">{formatAmount(line.taxableAmount)}</TableCell>
              <TableCell className="text-right">{formatAmount(line.lineTotal)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

import { DOCUMENT_STATUSES, type SalesReturn } from '@erp/shared';
import { Link } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { EnteredQuantity } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { deliveryChallanPaths } from '../delivery-challan/delivery-challan.api';
import { salesReturnApi, salesReturnPaths } from './sales-return.api';

/**
 * `/sales/returns/:id`: one return with its challan (a link when the user may open it), customer,
 * warehouse and lines, and the life-cycle actions per permission. Posting puts the stock back into
 * the warehouse; cancelling takes it out again, and a shortage is listed by the cancel dialog
 * (`DocumentActions`).
 */
export function SalesReturnViewPage() {
  const id = useRecordId();
  const query = salesReturnApi.useRecord(id);
  const remove = salesReturnApi.useDelete(id ?? '');
  const post = salesReturnApi.usePost(id ?? '');
  const cancel = salesReturnApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={salesReturnPaths.list}
        backLabel="All sales returns"
      />
    );
  }
  const salesReturn = query.data;
  const { deliveryChallan, warehouse, customer } = salesReturn;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={salesReturn.number ?? 'Draft sales return'}
        description={customer.name}
        badges={
          <DocumentStatusBadge
            status={salesReturn.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="sales.return"
            kind={POSTABLE_STATUS_KINDS[salesReturn.status]}
            entity="sales return"
            number={salesReturn.number}
            editTo={salesReturnPaths.edit(salesReturn.id)}
            listTo={salesReturnPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={() => post.mutateAsync()}
            onCancel={() => cancel.mutateAsync()}
            postEffect={`The returned quantities are added to stock in ${warehouse.name}.`}
            cancelEffect={`The returned quantities go out of stock in ${warehouse.name} again.`}
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Customer">{`${customer.code} — ${customer.name}`}</DetailItem>
            <DetailItem label="Number">{salesReturn.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(salesReturn.documentDate)}</DetailItem>
            <DetailItem label="Delivery challan">
              <Can permission="sales.deliveryChallan.view" fallback={deliveryChallan.number}>
                <Link
                  className="underline underline-offset-4"
                  to={deliveryChallanPaths.view(deliveryChallan.id)}
                >
                  {deliveryChallan.number}
                </Link>
              </Can>
            </DetailItem>
            <DetailItem label="Warehouse">{`${warehouse.code} — ${warehouse.name}`}</DetailItem>
            <DetailItem label="Reason">{salesReturn.reason}</DetailItem>
            <DetailItem label="Notes">{salesReturn.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(salesReturn.createdAt)}</DetailItem>
            {salesReturn.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(salesReturn.postedAt)}</DetailItem>
            )}
            {salesReturn.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(salesReturn.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <SalesReturnLines salesReturn={salesReturn} />
        </CardContent>
      </Card>
    </div>
  );
}

function SalesReturnLines({ salesReturn }: { salesReturn: SalesReturn }) {
  const showBin = salesReturn.lines.some((line) => line.bin !== null);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showBin && <TableHead>Bin</TableHead>}
            <TableHead className="text-right">Returned</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {salesReturn.lines.map((line) => (
            <TableRow key={line.id}>
              <TableCell>{line.lineNo}</TableCell>
              <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
              {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
              <TableCell className="text-right">
                <EnteredQuantity line={line} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

import { DOCUMENT_STATUSES, type DeliveryChallan } from '@erp/shared';
import { FileText, Undo2 } from 'lucide-react';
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
import { formatDate, formatQuantity } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentPdfButton } from '@/components/document/DocumentPdfButton';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { EnteredQuantity } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { salesOrderPaths } from '../sales-order/sales-order.api';
import {
  deliveryChallanApi,
  deliveryChallanPaths,
  deliveryChallanPdfPath,
  newInvoicePath,
  newReturnPath,
} from './delivery-challan.api';

/**
 * `/sales/delivery-challans/:id`: one challan with its lines (delivered, returned), the
 * life-cycle actions per permission, and "Create invoice" / "Return goods" once posted.
 */
export function DeliveryChallanViewPage() {
  const id = useRecordId();
  const query = deliveryChallanApi.useRecord(id);
  const remove = deliveryChallanApi.useDelete(id ?? '');
  const post = deliveryChallanApi.usePost(id ?? '');
  const cancel = deliveryChallanApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={deliveryChallanPaths.list}
        backLabel="All delivery challans"
      />
    );
  }
  const challan = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={challan.number ?? 'Draft delivery challan'}
        description={challan.customer.name}
        badges={
          <DocumentStatusBadge
            status={challan.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <>
            <DocumentPdfButton
              path={deliveryChallanPdfPath(challan.id)}
              fileName={`${challan.number ?? 'delivery-challan-draft'}.pdf`}
              permission="sales.deliveryChallan.print"
            />
            {challan.status === 'POSTED' && <NextStepLinks challanId={challan.id} />}
            <DocumentActions
              screen="sales.deliveryChallan"
              kind={POSTABLE_STATUS_KINDS[challan.status]}
              entity="delivery challan"
              number={challan.number}
              editTo={deliveryChallanPaths.edit(challan.id)}
              listTo={deliveryChallanPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect={`The quantities are taken out of stock in ${challan.warehouse.name}. This is refused if that stock is not there.`}
              cancelEffect="The quantities it took out are put back into stock. This is refused while an invoice or a return refers to it."
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Customer">{`${challan.customer.code} — ${challan.customer.name}`}</DetailItem>
            <DetailItem label="Number">{challan.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(challan.documentDate)}</DetailItem>
            <DetailItem label="Sales order">
              {challan.salesOrder !== null && (
                <Can permission="sales.order.view" fallback={challan.salesOrder.number}>
                  <Link
                    className="underline underline-offset-4"
                    to={salesOrderPaths.view(challan.salesOrder.id)}
                  >
                    {challan.salesOrder.number}
                  </Link>
                </Can>
              )}
            </DetailItem>
            <DetailItem label="Warehouse">{`${challan.warehouse.code} — ${challan.warehouse.name}`}</DetailItem>
            <DetailItem label="Vehicle no.">{challan.vehicleNo}</DetailItem>
            <DetailItem label="Transporter">{challan.transporter}</DetailItem>
            <DetailItem label="Notes">{challan.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(challan.createdAt)}</DetailItem>
            {challan.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(challan.postedAt)}</DetailItem>
            )}
            {challan.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(challan.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <DeliveryChallanLines challan={challan} />
        </CardContent>
      </Card>
    </div>
  );
}

/** The next documents of a posted challan, each behind its create permission. */
function NextStepLinks({ challanId }: { challanId: string }) {
  return (
    <>
      <Can permission="sales.invoice.create">
        <Button variant="outline" asChild>
          <Link to={newInvoicePath(challanId)}>
            <FileText />
            Create invoice
          </Link>
        </Button>
      </Can>
      <Can permission="sales.return.create">
        <Button variant="outline" asChild>
          <Link to={newReturnPath(challanId)}>
            <Undo2 />
            Return goods
          </Link>
        </Button>
      </Can>
    </>
  );
}

function DeliveryChallanLines({ challan }: { challan: DeliveryChallan }) {
  const showBin = challan.lines.some((line) => line.bin !== null);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showBin && <TableHead>Bin</TableHead>}
            <TableHead className="text-right">Delivered</TableHead>
            <TableHead className="text-right">Returned</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {challan.lines.map((line) => {
            const qty = (value: string) =>
              `${formatQuantity(value, line.item.uomDecimals)} ${line.item.uomCode}`;
            return (
              <TableRow key={line.id}>
                <TableCell>{line.lineNo}</TableCell>
                <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
                {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
                <TableCell className="text-right">
                  <EnteredQuantity line={line} />
                </TableCell>
                <TableCell className="text-right">{qty(line.returnedQty)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

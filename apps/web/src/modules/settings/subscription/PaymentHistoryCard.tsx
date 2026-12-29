import {
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_STATUSES,
  type OrganizationSubscriptionPayment,
} from '@erp/shared';
import { Badge } from '@/components/ui/badge';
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
import { ReceiptDownloadButton } from './ReceiptDownloadButton';

/** Every payment of the organization; with GST it has an invoice, older ones a receipt. */
export function PaymentHistoryCard({ payments }: { payments: OrganizationSubscriptionPayment[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Payment history</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Received on</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Users</TableHead>
                <TableHead className="text-right">GST ₹</TableHead>
                <TableHead className="text-right">Amount ₹</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Download</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} />
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

function PaymentRow({ payment }: { payment: OrganizationSubscriptionPayment }) {
  return (
    <TableRow>
      <TableCell className="font-mono">{payment.number}</TableCell>
      <TableCell>{formatDate(payment.receivedOn)}</TableCell>
      <TableCell>
        {formatDate(payment.periodFrom)} to {formatDate(payment.periodTo)}
      </TableCell>
      <TableCell className="text-right">{payment.seats}</TableCell>
      <TableCell className="text-right font-mono">
        {payment.gstAmount === null ? '—' : formatAmount(payment.gstAmount)}
      </TableCell>
      <TableCell className="text-right font-mono">{formatAmount(payment.amount)}</TableCell>
      <TableCell>{SUBSCRIPTION_PAYMENT_MODES[payment.mode]}</TableCell>
      <TableCell>
        <Badge variant={payment.status === 'POSTED' ? 'default' : 'secondary'}>
          {SUBSCRIPTION_PAYMENT_STATUSES[payment.status]}
        </Badge>
      </TableCell>
      <TableCell className="text-right">
        <ReceiptDownloadButton
          paymentId={payment.id}
          number={payment.number}
          label={payment.gstAmount === null ? 'Receipt' : 'Invoice'}
        />
      </TableCell>
    </TableRow>
  );
}

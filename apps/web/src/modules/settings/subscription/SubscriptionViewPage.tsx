import {
  isUnpaidPeriod,
  SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_STATUSES,
  type SubscriptionStatus,
} from '@erp/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { formatAmount } from '@/components/document/document-format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { ReceiptDownloadButton } from './ReceiptDownloadButton';
import { useSubscription } from './subscription.api';

/**
 * Status badge styling based on subscription status.
 */
function statusBadgeVariant(
  status: SubscriptionStatus,
): 'default' | 'secondary' | 'outline' | 'destructive' {
  switch (status) {
    case 'trial':
    case 'free':
      return 'secondary';
    case 'active':
      return 'default';
    case 'grace':
      return 'outline';
    case 'expired':
    case 'suspended':
      return 'destructive';
  }
}

/**
 * `/settings/subscription`: the organization's subscription plan, usage, status, and payment history.
 * Shows plan details, seat usage, subscription dates, and a list of all payments received, each
 * with its PDF receipt.
 */
export function SubscriptionViewPage() {
  const query = useSubscription();

  if (query.data === undefined) {
    return <PageQueryState query={query} backTo="/" backLabel="Dashboard" />;
  }

  const { subscription, payments } = query.data;
  const statusLabel = SUBSCRIPTION_STATUSES[subscription.status];

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="Subscription" description={subscription.planName} />

      <Card>
        <CardHeader>
          <CardTitle>Plan and usage</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Plan">{subscription.planName}</DetailItem>
            <DetailItem label="Status">
              <Badge variant={statusBadgeVariant(subscription.status)}>{statusLabel}</Badge>
            </DetailItem>
            <DetailItem label="Users">
              {subscription.seatsUsed} of {subscription.seats}{' '}
              {isUnpaidPeriod(subscription.status) ? 'allowed' : 'paid'}
            </DetailItem>
            <DetailItem label="Price">
              ₹{formatAmount(String(subscription.monthlyPrice))} per month
            </DetailItem>
          </DetailList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dates</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            {subscription.status === 'trial' && (
              <DetailItem label="Free trial ends on">
                {formatDate(subscription.trialEndsOn)}
              </DetailItem>
            )}
            {subscription.status === 'free' && (
              <DetailItem label="Free plan until">
                {formatDate(subscription.trialEndsOn)}
              </DetailItem>
            )}
            {subscription.status === 'active' && subscription.paidUntil && (
              <DetailItem label="Paid until">{formatDate(subscription.paidUntil)}</DetailItem>
            )}
            {subscription.status === 'grace' && subscription.graceEndsOn && (
              <DetailItem label="Access until">{formatDate(subscription.graceEndsOn)}</DetailItem>
            )}
            {subscription.status === 'expired' && (
              <DetailItem label="Subscription expired">Read-only access</DetailItem>
            )}
            {subscription.status === 'suspended' && (
              <DetailItem label="Account suspended">Contact support</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>

      {subscription.status !== 'suspended' && (
        <Card>
          <CardHeader>
            <CardTitle>Renew subscription</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              To renew or add users, contact Cipherverse.
            </p>
          </CardContent>
        </Card>
      )}

      {payments.length > 0 && (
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
                    <TableHead className="text-right">Amount ₹</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Receipt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="font-mono">{payment.number}</TableCell>
                      <TableCell>{formatDate(payment.receivedOn)}</TableCell>
                      <TableCell>
                        {formatDate(payment.periodFrom)} to {formatDate(payment.periodTo)}
                      </TableCell>
                      <TableCell className="text-right">{payment.seats}</TableCell>
                      <TableCell className="text-right font-mono">
                        {formatAmount(payment.amount)}
                      </TableCell>
                      <TableCell>{SUBSCRIPTION_PAYMENT_MODES[payment.mode]}</TableCell>
                      <TableCell>
                        <Badge variant={payment.status === 'POSTED' ? 'default' : 'secondary'}>
                          {SUBSCRIPTION_PAYMENT_STATUSES[payment.status]}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <ReceiptDownloadButton paymentId={payment.id} number={payment.number} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

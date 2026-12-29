import {
  addDaysIso,
  BILLING_INTERVALS,
  GATEWAY_SUBSCRIPTION_STATUSES,
  indiaToday,
  LIVE_GATEWAY_STATUSES,
  type AutoRenewal,
  type CompanySubscription,
} from '@erp/shared';
import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { Can } from '@/core/permissions/Can';
import { UserConfirmButton } from '../users/UserConfirmButton';
import { useCancelAutoRenewal, useCheckoutOptions } from './checkout.api';
import { subscriptionPaths } from './subscription.api';

/**
 * The next automatic charge: a later first charge, else the day after the paid period. `null`
 * when Razorpay will not charge on a known date.
 */
function nextChargeDate(
  renewal: AutoRenewal,
  paidUntil: string | null,
  today: string,
): string | null {
  if (renewal.status !== 'ACTIVE' && renewal.status !== 'AUTHENTICATED') return null;
  if (renewal.startsOn !== null && renewal.startsOn >= today) return renewal.startsOn;
  return paidUntil === null ? null : addDaysIso(paidUntil, 1);
}

const isLive = (status: AutoRenewal['status']) =>
  (LIVE_GATEWAY_STATUSES as readonly string[]).includes(status);

/** The automatic payment, with a warning when a charge failed and the switch to turn it off. */
export function AutoRenewalCard({ subscription }: { subscription: CompanySubscription }) {
  const renewal = useCheckoutOptions().data?.autoRenewal;
  const cancel = useCancelAutoRenewal();
  if (renewal === undefined || renewal === null) return null;

  const failed = renewal.status === 'PENDING' || renewal.status === 'HALTED';
  const next = nextChargeDate(renewal, subscription.paidUntil, indiaToday(new Date()));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Auto-renewal</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {failed && <FailedPayment status={renewal.status} />}
        <DetailList>
          <DetailItem label="Status">{GATEWAY_SUBSCRIPTION_STATUSES[renewal.status]}</DetailItem>
          <DetailItem label="Billing">{BILLING_INTERVALS[renewal.interval]}</DetailItem>
          <DetailItem label="Users">{renewal.seats}</DetailItem>
          <DetailItem label="Amount (GST included)">
            ₹{formatAmount(renewal.totalAmount)}
          </DetailItem>
          <DetailItem label="Next charge">{formatDate(next)}</DetailItem>
        </DetailList>
        {isLive(renewal.status) && (
          <Can permission="masters.company.edit">
            <UserConfirmButton
              destructive
              texts={{
                action: 'Turn off auto-renewal',
                pending: 'Turning off…',
                title: 'Turn off auto-renewal?',
                description:
                  'No more payments are taken automatically. Your access stays until the date you have paid for. No money is refunded.',
              }}
              onConfirm={() => cancel.mutateAsync()}
            />
          </Can>
        )}
      </CardContent>
    </Card>
  );
}

function FailedPayment({ status }: { status: AutoRenewal['status'] }) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertDescription>
        {status === 'PENDING'
          ? 'The last payment failed. Razorpay is trying again.'
          : 'The automatic payment failed and has stopped.'}
        <Can permission="masters.company.edit">
          <Button asChild variant="link">
            <Link to={subscriptionPaths.choosePlan}>Pay again</Link>
          </Button>
        </Can>
      </AlertDescription>
    </Alert>
  );
}

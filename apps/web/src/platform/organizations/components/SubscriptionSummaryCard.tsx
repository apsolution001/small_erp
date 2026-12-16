import type { CompanySubscription, OrganizationTrialKind } from '@erp/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { formatRupees } from '../../platform-format';
import { OrganizationStatusBadge } from './OrganizationStatusBadge';

/**
 * The organization's subscription now: status, plan, seats, price and its key dates. For an
 * organization the team created (`trialKind` FREE) the unpaid period's last day reads "Free until".
 */
export function SubscriptionSummaryCard({
  subscription,
  trialKind,
}: {
  subscription: CompanySubscription;
  trialKind: OrganizationTrialKind;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscription</CardTitle>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Status">
            <OrganizationStatusBadge status={subscription.status} trialKind={trialKind} />
          </DetailItem>
          <DetailItem label="Plan">{subscription.planName}</DetailItem>
          <DetailItem label="Seats used">
            {`${String(subscription.seatsUsed)} of ${String(subscription.seats)}`}
          </DetailItem>
          <DetailItem label="Price per month">{formatRupees(subscription.monthlyPrice)}</DetailItem>
          <DetailItem label={trialKind === 'FREE' ? 'Free until' : 'Trial ends'}>
            {formatDate(subscription.trialEndsOn)}
          </DetailItem>
          <DetailItem label="Paid until">
            {formatDate(subscription.paidUntil) || 'Never paid'}
          </DetailItem>
          <DetailItem label="Grace ends">{formatDate(subscription.graceEndsOn)}</DetailItem>
          <DetailItem label="Renews on day">
            {subscription.billingAnchorDay === null
              ? 'Set by the first payment'
              : String(subscription.billingAnchorDay)}
          </DetailItem>
          {subscription.suspendedAt !== null && (
            <>
              <DetailItem label="Suspended">{formatDateTime(subscription.suspendedAt)}</DetailItem>
              <DetailItem label="Suspended because">{subscription.suspendedReason}</DetailItem>
            </>
          )}
        </DetailList>
      </CardContent>
    </Card>
  );
}

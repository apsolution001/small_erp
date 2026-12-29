import { isUnpaidPeriod, SUBSCRIPTION_STATUSES, type SubscriptionStatus } from '@erp/shared';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { Can } from '@/core/permissions/Can';
import { renewsByItself } from './auto-renewal';
import { AutoRenewalCard } from './AutoRenewalCard';
import { useCheckoutOptions } from './checkout.api';
import { PaymentHistoryCard } from './PaymentHistoryCard';
import { RenewsByItselfNotice } from './RenewsByItselfNotice';
import { subscriptionPaths, useSubscription } from './subscription.api';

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
 * Shows plan details, seat usage, subscription dates, auto-renewal, the way to choose a plan and
 * all payments received, each with its PDF invoice or receipt.
 */
export function SubscriptionViewPage() {
  const query = useSubscription();
  const checkout = useCheckoutOptions();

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

      <AutoRenewalCard subscription={subscription} />

      {/* Waits for the options, so "Renew" never flashes for an auto-renewing organization. */}
      {subscription.status !== 'suspended' && !checkout.isPending && (
        <RenewCard
          paid={subscription.paidUntil !== null}
          automatic={renewsByItself(checkout.data?.autoRenewal)}
        />
      )}

      {payments.length > 0 && <PaymentHistoryCard payments={payments} />}
    </div>
  );
}

/** The way to pay online. Users added in the middle of a paid period are still arranged by hand. */
function RenewCard({ paid, automatic }: { paid: boolean; automatic: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{paid ? 'Renew subscription' : 'Choose a plan'}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {automatic ? (
          <RenewsByItselfNotice />
        ) : (
          <>
            <Can permission="masters.company.edit">
              <Button asChild>
                <Link to={subscriptionPaths.choosePlan}>{paid ? 'Renew' : 'Choose a plan'}</Link>
              </Button>
            </Can>
            <p className="text-sm text-muted-foreground">
              To add users in the middle of a paid period, contact Cipherverse.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

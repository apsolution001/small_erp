import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatDate } from '@/components/document/document-format';
import { subscriptionStatus, indiaToday } from '@erp/shared';
import type { CompanySubscription } from '@erp/shared';
import { usePermission } from '../permissions/use-permission';

/**
 * Days remaining in trial before showing the banner (3 = show if 3 or fewer days left).
 */
const TRIAL_WARNING_DAYS = 3;

/**
 * Returns the number of days remaining in the trial period.
 */
function daysRemainingInTrial(trialEndsOn: string): number {
  const today = indiaToday(new Date());
  const daysRemaining = Math.round(
    (new Date(trialEndsOn).getTime() - new Date(today).getTime()) / (1000 * 60 * 60 * 24),
  );
  return Math.max(0, daysRemaining + 1); // +1 because both ends inclusive
}

interface SubscriptionBannerProps {
  /** The subscription state from the session. */
  subscription: CompanySubscription | undefined;
}

/**
 * Subscription status banner shown at the top of AppLayout content when needed.
 * - Trial: shown only in the last 3 days before the free trial ends.
 * - Grace: shown when payment is due but the organization still has access.
 * - Expired: shown when the organization has no active subscription and is in read-only mode.
 * - Active/none: nothing is shown.
 *
 * The banner links to `/settings/subscription` only if the user can view company settings.
 */
export function SubscriptionBanner({ subscription }: SubscriptionBannerProps): React.ReactNode {
  const canViewSettings = usePermission('masters.company.view');

  if (!subscription) return null;

  const currentStatus = subscriptionStatus({
    now: new Date(),
    trialEndsOn: subscription.trialEndsOn,
    paidUntil: subscription.paidUntil,
    suspended: subscription.status === 'suspended',
  });

  // Trial warning: show only in the last TRIAL_WARNING_DAYS days
  if (currentStatus === 'trial') {
    const daysLeft = daysRemainingInTrial(subscription.trialEndsOn);
    if (daysLeft > TRIAL_WARNING_DAYS) return null;

    const message = `Free trial ends on ${formatDate(subscription.trialEndsOn)}`;
    return (
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertDescription className="flex items-center gap-2">
          {message}
          {canViewSettings && (
            <>
              <span className="mx-1">·</span>
              <Link to="/settings/subscription" className="underline hover:no-underline">
                View subscription
              </Link>
            </>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  // Grace period: payment due but still has access
  if (currentStatus === 'grace' && subscription.graceEndsOn) {
    const message = `Payment due. The app becomes read-only on ${formatDate(subscription.graceEndsOn)}`;
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="flex items-center gap-2">
          {message}
          {canViewSettings && (
            <>
              <span className="mx-1">·</span>
              <Link to="/settings/subscription" className="underline hover:no-underline">
                View subscription
              </Link>
            </>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  // Expired: no longer has access
  if (currentStatus === 'expired') {
    const message =
      'Subscription expired. The app is read-only: you can view and export, but not create or post. Contact Cipherverse to renew.';
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="flex items-center gap-2">
          {message}
          {canViewSettings && (
            <>
              <span className="mx-1">·</span>
              <Link to="/settings/subscription" className="underline hover:no-underline">
                View subscription
              </Link>
            </>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  return null;
}

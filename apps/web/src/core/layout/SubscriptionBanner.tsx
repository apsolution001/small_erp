import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatDate } from '@/components/document/document-format';
import { subscriptionStatus, indiaToday } from '@erp/shared';
import type { CompanySubscription } from '@erp/shared';
import { usePermission } from '../permissions/use-permission';

/**
 * Days left in a trial or free period before the banner shows (3 = show if 3 or fewer days left).
 */
const TRIAL_WARNING_DAYS = 3;

/**
 * Returns the number of days left in the trial / free period, today and the last day included.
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
 * - Trial: shown only in the last 3 days before the free trial ends ("Free trial ends on …").
 * - Free (a free period given by Cipherverse, owner 2026-12-16): the same rule and wording style,
 *   "Free plan ends on …" in its last 3 days.
 * - Grace: shown when payment is due but the organization still has access.
 * - Expired: shown when the organization has no active subscription and is in read-only mode
 *   (after grace, or after a trial / free period that was never paid).
 * - Active/none: nothing is shown.
 *
 * The status is worked out again from the session's facts with the real clock, so a tab left open
 * across India midnight shows the right banner. The banner links to `/settings/subscription` only
 * if the user can view company settings. In the trial, grace and expired states a user who can also
 * edit them gets "Choose a plan".
 */
export function SubscriptionBanner({ subscription }: SubscriptionBannerProps): React.ReactNode {
  const canViewSettings = usePermission('masters.company.view');
  // The choose-plan page is under Settings → Subscription, so it needs both.
  const canEditSettings = usePermission('masters.company.edit');
  const canChoosePlan = canViewSettings && canEditSettings;

  if (!subscription) return null;

  const currentStatus = subscriptionStatus({
    now: new Date(),
    trialEndsOn: subscription.trialEndsOn,
    trialKind: subscription.trialKind,
    paidUntil: subscription.paidUntil,
    suspended: subscription.status === 'suspended',
  });

  // Trial / free period warning: show only in the last TRIAL_WARNING_DAYS days.
  if (currentStatus === 'trial' || currentStatus === 'free') {
    const daysLeft = daysRemainingInTrial(subscription.trialEndsOn);
    if (daysLeft > TRIAL_WARNING_DAYS) return null;
    const period = currentStatus === 'free' ? 'Free plan' : 'Free trial';
    return (
      <BannerAlert
        tone="info"
        message={`${period} ends on ${formatDate(subscription.trialEndsOn)}`}
        canViewSettings={canViewSettings}
        canChoosePlan={canChoosePlan && currentStatus === 'trial'}
      />
    );
  }

  // Grace period: payment due but still has access
  if (currentStatus === 'grace' && subscription.graceEndsOn) {
    return (
      <BannerAlert
        tone="warning"
        message={`Payment due. The app becomes read-only on ${formatDate(subscription.graceEndsOn)}`}
        canViewSettings={canViewSettings}
        canChoosePlan={canChoosePlan}
      />
    );
  }

  // Expired: no longer has access
  if (currentStatus === 'expired') {
    return (
      <BannerAlert
        tone="warning"
        message="Subscription expired. The app is read-only: you can view and export, but not create or post."
        canViewSettings={canViewSettings}
        canChoosePlan={canChoosePlan}
      />
    );
  }

  return null;
}

/** One banner: the message and the links the user is allowed to follow. */
function BannerAlert({
  tone,
  message,
  canViewSettings,
  canChoosePlan,
}: {
  tone: 'info' | 'warning';
  message: string;
  canViewSettings: boolean;
  canChoosePlan: boolean;
}) {
  const Icon = tone === 'info' ? AlertCircle : AlertTriangle;
  return (
    <Alert variant={tone === 'info' ? 'default' : 'destructive'}>
      <Icon className="h-4 w-4" />
      <AlertDescription className="flex items-center gap-2">
        {message}
        {canChoosePlan && (
          <>
            <span>·</span>
            <Link to="/settings/subscription/choose-plan" className="underline hover:no-underline">
              Choose a plan
            </Link>
          </>
        )}
        {canViewSettings && (
          <>
            <span>·</span>
            <Link to="/settings/subscription" className="underline hover:no-underline">
              View subscription
            </Link>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

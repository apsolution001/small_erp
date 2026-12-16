import {
  ORGANIZATION_TRIAL_KINDS,
  type OrganizationTrialKind,
  type SubscriptionStatus,
} from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { SubscriptionStatusBadge } from '../../components/SubscriptionStatusBadge';

/**
 * An organization's status on the organization screens: a FREE period given by the team (owner
 * 2026-12-16) is the `trial` status with `trialKind` FREE, shown as "Free" (same soft look as a
 * trial) so the team can tell it from a sign-up trial. Every other status is the shared badge.
 */
export function OrganizationStatusBadge({
  status,
  trialKind,
}: {
  status: SubscriptionStatus;
  trialKind: OrganizationTrialKind;
}) {
  if (status === 'trial' && trialKind === 'FREE') {
    return <Badge variant="secondary">{ORGANIZATION_TRIAL_KINDS.FREE}</Badge>;
  }
  return <SubscriptionStatusBadge status={status} />;
}

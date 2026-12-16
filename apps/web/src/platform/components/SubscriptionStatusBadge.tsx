import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';

type BadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive';

/**
 * Badge colour of each derived status: paid = filled, unpaid period (sign-up trial or free period)
 * = soft, payment due = outlined, no normal use (read-only or no login) = red. The label tells a
 * trial ("Trial") from a free period ("Free").
 */
const VARIANTS: Readonly<Record<SubscriptionStatus, BadgeVariant>> = {
  active: 'default',
  trial: 'secondary',
  free: 'secondary',
  grace: 'outline',
  expired: 'destructive',
  suspended: 'destructive',
};

/** An organization's subscription status, label from the shared constants. */
export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  return <Badge variant={VARIANTS[status]}>{SUBSCRIPTION_STATUSES[status]}</Badge>;
}

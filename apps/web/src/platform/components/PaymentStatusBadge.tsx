import { SUBSCRIPTION_PAYMENT_STATUSES, type SubscriptionPaymentStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';

/** A subscription payment's status: Posted (outlined) or Cancelled (red). */
export function SubscriptionPaymentStatusBadge({ status }: { status: SubscriptionPaymentStatus }) {
  return (
    <Badge variant={status === 'CANCELLED' ? 'destructive' : 'outline'}>
      {SUBSCRIPTION_PAYMENT_STATUSES[status]}
    </Badge>
  );
}

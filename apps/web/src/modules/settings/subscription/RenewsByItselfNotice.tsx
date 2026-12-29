import { RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Shown instead of choosing a plan while Razorpay still charges by itself. */
export function RenewsByItselfNotice() {
  return (
    <Alert role="status">
      <RefreshCw />
      <AlertDescription>
        Your subscription renews by itself. To change the plan or the number of users, turn off
        auto-renewal, then choose the new plan.
      </AlertDescription>
    </Alert>
  );
}

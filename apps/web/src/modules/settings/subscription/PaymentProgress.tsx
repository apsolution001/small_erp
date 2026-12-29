import { CircleCheck, Clock } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { ReceiptDownloadButton } from './ReceiptDownloadButton';
import { subscriptionPaths, useSubscription } from './subscription.api';
import type { PaymentPhase } from './use-checkout-payment';

/** What the page shows after Razorpay reported a payment. */
export function PaymentProgress({
  phase,
  startsOn,
}: {
  phase: Extract<PaymentPhase, 'confirming' | 'slow' | 'done'>;
  startsOn: string | null;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        {phase === 'done' ? (
          <PaymentDone startsOn={startsOn} />
        ) : (
          <Alert role="status">
            <Clock />
            <AlertTitle>Confirming your payment…</AlertTitle>
            <AlertDescription>
              {phase === 'slow'
                ? 'Your payment is still being confirmed. Do not pay again. This page updates by itself.'
                : 'Do not pay again. This usually takes less than a minute.'}
            </AlertDescription>
          </Alert>
        )}
        <Button asChild variant="outline">
          <Link to={subscriptionPaths.view}>View subscription</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/** Success. A later first payment has no invoice yet; otherwise it is the newest GST one. */
function PaymentDone({ startsOn }: { startsOn: string | null }) {
  const query = useSubscription();
  const invoice = query.isFetching
    ? undefined
    : query.data?.payments.find((p) => p.status === 'POSTED' && p.gstAmount !== null);

  return (
    <>
      <Alert role="status">
        <CircleCheck />
        <AlertTitle>
          {startsOn === null ? 'Payment received' : 'Auto-renewal is turned on'}
        </AlertTitle>
        <AlertDescription>
          {startsOn === null
            ? 'Your subscription is active. The GST invoice is also sent by email.'
            : `Your first payment is on ${formatDate(startsOn)}.`}
        </AlertDescription>
      </Alert>
      {startsOn === null && invoice !== undefined && (
        <ReceiptDownloadButton paymentId={invoice.id} number={invoice.number} label="Invoice" />
      )}
    </>
  );
}

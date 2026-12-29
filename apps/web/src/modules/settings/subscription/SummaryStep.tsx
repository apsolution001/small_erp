import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { useCheckoutQuote } from './checkout.api';
import type { Plan } from './choose-plan-form';
import { QuoteSummary } from './QuoteSummary';

/** Step 3: the price with GST from the API, and "Pay now". */
export function SummaryStep({
  plan,
  paying,
  error,
  onPay,
  onBack,
}: {
  plan: Plan;
  paying: boolean;
  /** Why the last payment did not happen. */
  error: string | null;
  onPay: () => void;
  onBack: () => void;
}) {
  const quote = useCheckoutQuote(plan);
  const quoteError = quote.isError ? serverFormErrors(quote.error, { fields: [] }).form : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>3. Check and pay</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FormAlert message={quoteError ?? error} />
        {quote.data !== undefined && <QuoteSummary quote={quote.data} />}
        {quote.isPending && <Skeleton className="h-40" />}
        <div className="flex gap-2">
          <Button disabled={paying || quote.data === undefined || quote.isError} onClick={onPay}>
            {paying ? 'Opening payment…' : 'Pay now'}
          </Button>
          <Button variant="outline" disabled={paying} onClick={onBack}>
            Back
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

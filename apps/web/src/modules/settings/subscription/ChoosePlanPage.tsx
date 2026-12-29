import type { CheckoutOptions } from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { renewsByItself } from './auto-renewal';
import { BillingStep } from './BillingStep';
import { useCheckoutOptions } from './checkout.api';
import { minimumSeats, type Plan } from './choose-plan-form';
import { PaymentProgress } from './PaymentProgress';
import { PlanStep } from './PlanStep';
import { RenewsByItselfNotice } from './RenewsByItselfNotice';
import { subscriptionPaths } from './subscription.api';
import { SummaryStep } from './SummaryStep';
import { useCheckoutPayment } from './use-checkout-payment';

/** `/settings/subscription/choose-plan`: users and billing, billing details, then payment. */
export function ChoosePlanPage() {
  const query = useCheckoutOptions();

  if (query.data === undefined) {
    return (
      <PageQueryState query={query} backTo={subscriptionPaths.view} backLabel="Subscription" />
    );
  }
  return <ChoosePlanSteps options={query.data} />;
}

function ChoosePlanSteps({ options }: { options: CheckoutOptions }) {
  const session = useAuthenticatedSession();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [plan, setPlan] = useState<Plan>(() => ({
    seats: Math.max(
      options.autoRenewal?.seats ?? session.subscription?.seats ?? 1,
      minimumSeats(options.seatsUsed),
    ),
    interval: options.autoRenewal?.interval ?? 'MONTHLY',
  }));
  // Held here so that going between the steps never loses a payment in progress.
  const { phase, error, startsOn, pay } = useCheckoutPayment(plan);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="Choose a plan" />
      {phase === 'confirming' || phase === 'slow' || phase === 'done' ? (
        <PaymentProgress phase={phase} startsOn={startsOn} />
      ) : renewsByItself(options.autoRenewal) ? (
        <>
          <RenewsByItselfNotice />
          <Button asChild variant="outline" className="self-start">
            <Link to={subscriptionPaths.view}>View subscription</Link>
          </Button>
        </>
      ) : (
        <>
          {!options.paymentsEnabled && (
            <Alert>
              <CircleAlert />
              <AlertDescription>
                Online payment is not available right now. Contact Cipherverse to pay.
              </AlertDescription>
            </Alert>
          )}
          {(step === 1 || !options.paymentsEnabled) && (
            <PlanStep
              initial={plan}
              seatsUsed={options.seatsUsed}
              canContinue={options.paymentsEnabled}
              onNext={(next) => {
                setPlan(next);
                setStep(2);
              }}
            />
          )}
          {step === 2 && options.paymentsEnabled && (
            <BillingStep
              details={options.billingDetails}
              onBack={() => {
                setStep(1);
              }}
              onNext={() => {
                setStep(3);
              }}
            />
          )}
          {step === 3 && options.paymentsEnabled && (
            <SummaryStep
              plan={plan}
              paying={phase === 'paying'}
              error={error}
              onPay={() => void pay()}
              onBack={() => {
                setStep(2);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

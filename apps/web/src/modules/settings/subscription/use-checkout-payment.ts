/**
 * The payment itself: start the checkout, open Razorpay, then wait for the confirmation. Only
 * the webhook activates a subscription, so a success in the window is shown as "confirming".
 */
import type { CheckoutConfirmInput, CheckoutQuoteRequest, CheckoutSession } from '@erp/shared';
import { useEffect, useRef, useState } from 'react';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { useConfirmPayment, useStartCheckout } from './checkout.api';
import { CHECKOUT_BLOCKED_MESSAGE, loadRazorpay } from './razorpay-checkout';

export const PAYMENT_NOT_COMPLETED_MESSAGE = 'Payment was not completed. Try again.';
/** How long the screen waits before saying the confirmation is taking longer. */
const CONFIRM_WAIT_MS = 120_000;

export type PaymentPhase = 'idle' | 'paying' | 'confirming' | 'slow' | 'done';

interface Paid {
  confirmation: CheckoutConfirmInput;
  startsOn: string | null;
}

function startMessage(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message === CHECKOUT_BLOCKED_MESSAGE) return error.message;
  return UNEXPECTED_ERROR_MESSAGE;
}

async function openCheckout(
  session: CheckoutSession,
  events: { paid: (paid: Paid) => void; failed: () => void; closed: () => void },
): Promise<void> {
  const Razorpay = await loadRazorpay();
  const { name, email, contact } = session.prefill;
  let succeeded = false;
  const checkout = new Razorpay({
    key: session.keyId,
    subscription_id: session.gatewaySubscriptionId,
    name: 'Small ERP',
    prefill: { name, email, ...(contact === null ? {} : { contact }) },
    handler: (response) => {
      succeeded = true;
      events.paid({
        confirmation: {
          paymentId: response.razorpay_payment_id,
          gatewaySubscriptionId: response.razorpay_subscription_id,
          signature: response.razorpay_signature,
        },
        startsOn: session.quote.startsOn,
      });
    },
    modal: {
      ondismiss: () => {
        if (!succeeded) events.closed();
      },
    },
  });
  checkout.on('payment.failed', events.failed);
  checkout.open();
}

export function useCheckoutPayment(request: CheckoutQuoteRequest) {
  const start = useStartCheckout();
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<Paid | null>(null);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: a double click arrives before the button is drawn disabled.
  const busy = useRef(false);
  const confirm = useConfirmPayment(paid?.confirmation ?? null, slow);

  useEffect(() => {
    if (paid === null) return undefined;
    const timer = setTimeout(() => {
      setSlow(true);
    }, CONFIRM_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [paid]);

  const release = (message: string) => {
    busy.current = false;
    setPaying(false);
    setError(message);
  };

  const pay = async () => {
    if (busy.current) return;
    busy.current = true;
    setPaying(true);
    setError(null);
    try {
      await openCheckout(await start.mutateAsync(request), {
        paid: (result) => {
          setError(null);
          setPaid(result);
        },
        // The window stays open for another try, so the button stays locked until it closes.
        failed: () => {
          setError(PAYMENT_NOT_COMPLETED_MESSAGE);
        },
        closed: () => {
          release(PAYMENT_NOT_COMPLETED_MESSAGE);
        },
      });
    } catch (caught) {
      release(startMessage(caught));
    }
  };

  let phase: PaymentPhase = paying ? 'paying' : 'idle';
  if (paid !== null) {
    if (confirm.data?.activated === true) phase = 'done';
    else phase = slow ? 'slow' : 'confirming';
  }
  return { phase, error, startsOn: paid?.startsOn ?? null, pay };
}

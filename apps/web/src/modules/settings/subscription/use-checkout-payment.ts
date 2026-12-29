/**
 * The payment itself: start the checkout, open Razorpay, then wait for the confirmation. Only
 * the webhook activates a subscription, so a success in the window is shown as "confirming".
 */
import type { CheckoutConfirmInput, CheckoutQuoteRequest, CheckoutSession } from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import { refreshAfterPayment, useConfirmPayment, useStartCheckout } from './checkout.api';
import { CHECKOUT_BLOCKED_MESSAGE, loadRazorpay } from './razorpay-checkout';

export const PAYMENT_NOT_COMPLETED_MESSAGE = 'Payment was not completed. Try again.';
/** A closed window says nothing about the money: a UPI approval may still be on its way. */
export const WINDOW_CLOSED_MESSAGE =
  'The payment window was closed. If you already approved the payment, wait a minute before trying again.';
/** After a close the subscription is read again this often, this many times (one minute). */
const CLOSED_CHECK_MS = 5000;
const CLOSED_CHECKS = 12;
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
  stillHere: () => boolean,
): Promise<void> {
  const Razorpay = await loadRazorpay();
  // The user left while it was loading: the window must not appear over another page.
  if (!stillHere()) return;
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

/** True while the screen is shown, read at call time. */
function useStillHere(): () => boolean {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return () => here.current;
}

/** After a closed window, looks for a payment the webhook records anyway. */
function useCheckAfterClose(active: boolean, done: () => void): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!active) return undefined;
    let checks = 0;
    const timer = setInterval(() => {
      checks += 1;
      void refreshAfterPayment(queryClient);
      if (checks >= CLOSED_CHECKS) done();
    }, CLOSED_CHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, done, queryClient]);
}

export function useCheckoutPayment(request: CheckoutQuoteRequest) {
  const start = useStartCheckout();
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<Paid | null>(null);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: a double click arrives before the button is drawn disabled.
  const busy = useRef(false);
  const [closed, setClosed] = useState(false);
  const stillHere = useStillHere();
  const stopChecking = useCallback(() => {
    setClosed(false);
  }, []);
  useCheckAfterClose(closed, stopChecking);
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
    setClosed(false);
    try {
      const events = {
        paid: (result: Paid) => {
          setError(null);
          setPaid(result);
        },
        // The window stays open for another try, so the button stays locked until it closes.
        failed: () => {
          setError(PAYMENT_NOT_COMPLETED_MESSAGE);
        },
        closed: () => {
          release(WINDOW_CLOSED_MESSAGE);
          setClosed(true);
        },
      };
      await openCheckout(await start.mutateAsync(request), events, stillHere);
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

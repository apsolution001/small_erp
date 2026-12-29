/**
 * Razorpay's own Checkout script, loaded once and only when someone presses "Pay now", and the
 * small typed part of it the app uses.
 */
const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

export const CHECKOUT_BLOCKED_MESSAGE =
  'The payment window could not be loaded. Your network or an ad blocker may be blocking checkout.razorpay.com. Allow it and try again.';

export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  subscription_id: string;
  name: string;
  prefill: { name: string; email: string; contact?: string };
  handler: (response: RazorpaySuccess) => void;
  modal: { ondismiss: () => void };
}

export interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', listener: () => void) => void;
}

export type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let loading: Promise<RazorpayConstructor> | null = null;

function addScript(): Promise<RazorpayConstructor> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      // Forget the failure, so the next press tries again.
      loading = null;
      reject(new Error(CHECKOUT_BLOCKED_MESSAGE));
    };
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
}

/** The Checkout constructor; rejects with a plain message when the script is blocked. */
export function loadRazorpay(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= addScript();
  return loading;
}

/**
 * Choose plan and pay (owner, 2026-12-29), on the contract `billing/checkout.ts`:
 * options, billing details, quote, checkout, confirm and turning auto-renewal off. Everything
 * is for the session's own company, and the browser never sends an amount.
 */
import {
  CHECKOUT_ROUTES,
  checkoutConfirmSchema,
  checkoutOptionsSchema,
  checkoutQuoteSchema,
  checkoutSessionSchema,
  type BillingDetailsInput,
  type CheckoutConfirmInput,
  type CheckoutQuoteRequest,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/core/api/client';
import { sessionQueryKey } from '@/core/auth/session.api';
import { subscriptionKeys } from './subscription.api';

/** Under the subscription key, so refreshing the subscription refreshes these too. */
export const checkoutKeys = {
  options: [...subscriptionKeys.detail, 'checkout'] as const,
  quote: (request: CheckoutQuoteRequest) => [...subscriptionKeys.detail, 'quote', request] as const,
};

const CONFIRM_POLL_MS = 3000;
/** After the first wait the page keeps checking, only less often. */
const CONFIRM_SLOW_POLL_MS = 15_000;

export function useCheckoutOptions() {
  return useQuery({
    queryKey: checkoutKeys.options,
    queryFn: ({ signal }) => api.get(CHECKOUT_ROUTES.options, checkoutOptionsSchema, { signal }),
  });
}

export function useSaveBillingDetails() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BillingDetailsInput) =>
      api.put(CHECKOUT_ROUTES.billingDetails, z.unknown(), body),
    // The saved state decides the GST split, so the options and any quote are read again.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: subscriptionKeys.detail }),
  });
}

export function useCheckoutQuote(request: CheckoutQuoteRequest) {
  return useQuery({
    queryKey: checkoutKeys.quote(request),
    queryFn: ({ signal }) =>
      api.post(CHECKOUT_ROUTES.quote, checkoutQuoteSchema, request, { signal }),
  });
}

export function useStartCheckout() {
  return useMutation({
    mutationFn: (request: CheckoutQuoteRequest) =>
      api.post(CHECKOUT_ROUTES.checkout, checkoutSessionSchema, request),
  });
}

/** The banner and the read-only state come from the session, so it is read again too. */
export async function refreshAfterPayment(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: subscriptionKeys.detail }),
    queryClient.refetchQueries({ queryKey: sessionQueryKey, exact: true }),
  ]);
}

/**
 * Asks whether the payment is recorded until it is (`activated`, set by Razorpay's signed
 * webhook). A failed ask is simply asked again: the money is already paid.
 */
export function useConfirmPayment(confirmation: CheckoutConfirmInput | null, slow: boolean) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['checkout-confirm', confirmation?.paymentId ?? null],
    enabled: confirmation !== null,
    queryFn: async ({ signal }) => {
      const answer = await api.post(CHECKOUT_ROUTES.confirm, checkoutConfirmSchema, confirmation, {
        signal,
      });
      if (answer.activated) await refreshAfterPayment(queryClient);
      return answer;
    },
    retry: false,
    refetchInterval: (query) => {
      if (query.state.data?.activated === true) return false;
      return slow ? CONFIRM_SLOW_POLL_MS : CONFIRM_POLL_MS;
    },
  });
}

export function useCancelAutoRenewal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(CHECKOUT_ROUTES.cancelAutoRenewal, z.unknown()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: subscriptionKeys.detail }),
  });
}

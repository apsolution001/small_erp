/**
 * Fixtures and the mounted "Choose a plan" page for the checkout tests: a mocked API and a fake
 * Razorpay window. The test file mocks the controls and `./razorpay-checkout` itself.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import type { CheckoutOptions, CheckoutQuote, CompanySubscription } from '@erp/shared';
import { expect, vi } from 'vitest';
import {
  renderClient,
  serveApi,
  type ApiHandler,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import { submit } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { ChoosePlanPage } from './ChoosePlanPage';
import type { RazorpayOptions } from './razorpay-checkout';

export const OPTIONS_GET = 'GET /settings/subscription/checkout';
export const SAVE = 'PUT /settings/subscription/billing-details';
export const QUOTE = 'POST /settings/subscription/checkout/quote';
export const CHECKOUT = 'POST /settings/subscription/checkout';
export const CONFIRM = 'POST /settings/subscription/checkout/confirm';
export const SIGNATURE = 'f'.repeat(64);

export const DETAILS = {
  name: 'Ravi Steel',
  email: 'accounts@shop.com',
  gstin: null,
  address: '1 Market Road',
  city: 'Pune',
  stateCode: '27',
  pincode: '411001',
};

export function options(patch: Partial<CheckoutOptions> = {}): CheckoutOptions {
  return {
    paymentsEnabled: true,
    billingDetails: DETAILS,
    billingDetailsSaved: true,
    seatsUsed: 1,
    autoRenewal: null,
    ...patch,
  };
}

/** 1 user, monthly, inside the seller's state: ₹200 + 9% + 9% = ₹236. */
export function quote(patch: Partial<CheckoutQuote> = {}): CheckoutQuote {
  return {
    seats: 1,
    interval: 'MONTHLY',
    planName: 'Solo',
    monthlyPrice: 200,
    taxableAmount: '200.00',
    gstRate: 18,
    cgstAmount: '18.00',
    sgstAmount: '18.00',
    igstAmount: '0.00',
    gstAmount: '36.00',
    totalAmount: '236.00',
    periodFrom: '2027-01-01',
    periodTo: '2027-01-31',
    startsOn: null,
    ...patch,
  };
}

export function subscription(patch: Partial<CompanySubscription> = {}): CompanySubscription {
  return {
    status: 'trial',
    access: 'full',
    trialEndsOn: '2027-01-14',
    trialKind: 'TRIAL',
    paidUntil: null,
    graceEndsOn: null,
    billingAnchorDay: null,
    seats: 1,
    seatsUsed: 1,
    monthlyPrice: 200,
    planName: 'Solo',
    suspendedAt: null,
    suspendedReason: null,
    ...patch,
  };
}

/** The windows Razorpay was asked to open. */
export class FakeRazorpay {
  static opened: FakeRazorpay[] = [];
  readonly options: RazorpayOptions;
  failed: () => void = () => undefined;
  constructor(options: RazorpayOptions) {
    this.options = options;
  }
  open(): void {
    FakeRazorpay.opened.push(this);
  }
  on(_event: 'payment.failed', listener: () => void): void {
    this.failed = listener;
  }
  pay(): void {
    this.options.handler({
      razorpay_payment_id: 'pay_1',
      razorpay_subscription_id: 'sub_1',
      razorpay_signature: SIGNATURE,
    });
  }
}

export function openChoosePlan(
  handlers: Record<string, ApiHandler> = {},
  plan: Partial<CompanySubscription> = {},
) {
  const calls = serveApi({
    [OPTIONS_GET]: () => options(),
    [SAVE]: ({ body }) => body,
    [QUOTE]: () => quote(),
    [CHECKOUT]: () => ({
      keyId: 'rzp_test_1',
      gatewaySubscriptionId: 'sub_1',
      quote: quote(),
      prefill: { name: 'Ravi Kumar', email: 'ravi@shop.com', contact: null },
    }),
    [CONFIRM]: () => ({ activated: false }),
    ...handlers,
  });
  const session = { ...testSession([], true), subscription: subscription(plan) };
  const page = renderClient('/', session, [{ path: '/', element: <ChoosePlanPage /> }]);
  return { page, calls };
}

export const see = (page: ClientPage, text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

/** From step 1 to "Check and pay", with the price on screen. */
export async function toSummary(page: ClientPage): Promise<void> {
  await see(page, '1. Choose your plan');
  await submit();
  await see(page, '2. Billing details');
  await submit();
  await see(page, '3. Check and pay');
  await see(page, 'Total');
}

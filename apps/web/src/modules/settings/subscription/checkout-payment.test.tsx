/**
 * "Pay now" to "activated": one checkout per press, Razorpay's window (success, failure, closed,
 * blocked) and the confirmation polling. Only the API's `activated` shows success.
 */
import { environmentManager } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  advance,
  click,
  FAKED_TIMERS,
  installBrowser,
  resetSeen,
  seen,
  settle,
} from '@/components/document/control-test-utils';
import {
  CHECKOUT,
  CONFIRM,
  FakeRazorpay,
  openChoosePlan,
  options,
  quote,
  SIGNATURE,
  subscription,
  toSummary,
} from './checkout-test-utils';

const razorpay = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock('./razorpay-checkout', async (original) => ({
  ...(await original<object>()),
  loadRazorpay: razorpay.load,
}));
vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/textarea', async () =>
  (await import('@/components/document/control-test-utils')).mockTextarea(),
);
vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/core/options/SearchableSelect', async () =>
  (await import('@/components/document/control-test-utils')).mockSelect(),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);

const NOT_COMPLETED = 'Payment was not completed. Try again.';
const CLOSED =
  'The payment window was closed. If you already approved the payment, wait a minute before trying again.';
const OPTIONS = 'GET /settings/subscription/checkout';
const OVERVIEW = 'GET /settings/subscription';

// Query decides at import time that there is no browser and would never poll.
beforeAll(() => {
  environmentManager.setIsServer(() => false);
});
afterAll(() => {
  environmentManager.setIsServer(() => typeof window === 'undefined');
});
beforeEach(() => {
  installBrowser();
  resetSeen();
  FakeRazorpay.opened = [];
  razorpay.load.mockReset();
  razorpay.load.mockResolvedValue(FakeRazorpay);
});
afterEach(() => {
  unmountPages();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The summary step, then fake timers for everything that happens after "Pay now". */
async function ready(handlers: Record<string, ApiHandler> = {}) {
  const view = openChoosePlan(handlers);
  await toSummary(view.page);
  vi.useFakeTimers(FAKED_TIMERS);
  return view;
}

async function pressPay() {
  click('Pay now');
  await advance(500);
}

function checkout(): FakeRazorpay {
  const opened = FakeRazorpay.opened[0];
  if (opened === undefined) throw new Error('Razorpay was not opened.');
  return opened;
}

async function paid() {
  checkout().pay();
  await advance(500);
}

describe('positive cases', () => {
  it('opens Razorpay for the started subscription, without an amount from the browser', async () => {
    const { calls } = await ready();
    await pressPay();
    expect(callsTo(calls, CHECKOUT)[0]?.body).toEqual({ seats: 1, interval: 'MONTHLY' });
    expect(checkout().options).toMatchObject({
      key: 'rzp_test_1',
      subscription_id: 'sub_1',
      prefill: { name: 'Ravi Kumar', email: 'ravi@shop.com' },
    });
    expect(checkout().options.prefill).not.toHaveProperty('contact');
  });

  it('confirms with the signature and shows success with the invoice once activated', async () => {
    let activated = false;
    const invoice = {
      id: '4f5a6b7c-8d9e-4f0a-9b1c-2d3e4f5a6b7c',
      number: 'SUB-0127-0001',
      kind: 'SUBSCRIPTION',
      receivedOn: '2027-01-01',
      periodFrom: '2027-01-01',
      periodTo: '2027-01-31',
      seats: 1,
      amount: '236.00',
      taxableAmount: '200.00',
      gstAmount: '36.00',
      mode: 'CARD',
      status: 'POSTED',
    };
    const { page, calls } = await ready({
      [CONFIRM]: () => ({ activated }),
      [OVERVIEW]: () => ({ subscription: subscription(), payments: [invoice] }),
    });
    await pressPay();
    await paid();
    expect(page.text()).toContain('Confirming your payment…');
    expect(callsTo(calls, CONFIRM)[0]?.body).toEqual({
      paymentId: 'pay_1',
      gatewaySubscriptionId: 'sub_1',
      signature: SIGNATURE,
    });

    activated = true;
    await advance(3500);
    expect(page.text()).toContain('Payment received');
    expect(page.text()).toContain('Your subscription is active.');
    expect(page.elements('button').map((button) => button.getAttribute('aria-label'))).toContain(
      'Download invoice SUB-0127-0001',
    );
  });

  it('says auto-renewal is on, with the first payment date, for a later start', async () => {
    const { page } = await ready({
      [CHECKOUT]: () => ({
        keyId: 'rzp_test_1',
        gatewaySubscriptionId: 'sub_1',
        quote: quote({ startsOn: '2027-02-01' }),
        prefill: { name: 'Ravi', email: 'ravi@shop.com', contact: '9876543210' },
      }),
      [CONFIRM]: () => ({ activated: true }),
    });
    await pressPay();
    expect(checkout().options.prefill.contact).toBe('9876543210');
    await paid();
    expect(page.text()).toContain('Auto-renewal is turned on');
    expect(page.text()).toContain('Your first payment is on 01 Feb 2027.');
  });
});

describe('negative cases', () => {
  it('says the window was closed, not that the payment failed', async () => {
    const { page, calls } = await ready();
    await pressPay();
    checkout().options.modal.ondismiss();
    await advance(500);
    expect(page.text()).toContain(CLOSED);
    expect(page.text()).not.toContain(NOT_COMPLETED);
    expect(seen.buttons.get('Pay now')?.disabled).toBe(false);
    expect(callsTo(calls, CONFIRM)).toHaveLength(0);
  });

  it('keeps the button locked after a failed attempt while the window stays open', async () => {
    const { page } = await ready();
    await pressPay();
    checkout().failed();
    await settle();
    expect(page.text()).toContain(NOT_COMPLETED);
    expect(seen.buttons.get('Opening payment…')?.disabled).toBe(true);
  });

  it('shows a plain message when the script is blocked', async () => {
    const { CHECKOUT_BLOCKED_MESSAGE } = await import('./razorpay-checkout');
    razorpay.load.mockRejectedValue(new Error(CHECKOUT_BLOCKED_MESSAGE));
    const { page } = await ready();
    await pressPay();
    expect(page.text()).toContain('The payment window could not be loaded.');
    expect(seen.buttons.get('Pay now')?.disabled).toBe(false);
  });

  it('shows why the checkout was refused and opens nothing', async () => {
    const message = 'A payment is being confirmed. Wait a minute.';
    const { page } = await ready({
      [CHECKOUT]: () => refusal(409, 'not_allowed', message),
    });
    await pressPay();
    expect(page.text()).toContain(message);
    expect(FakeRazorpay.opened).toHaveLength(0);
  });
});

describe('edge cases', () => {
  it('creates one checkout for a double click', async () => {
    const { calls } = await ready();
    click('Pay now');
    click('Pay now');
    await advance(500);
    expect(callsTo(calls, CHECKOUT)).toHaveLength(1);
    expect(FakeRazorpay.opened).toHaveLength(1);
  });

  it('checks the subscription for one minute after the window is closed', async () => {
    const { calls } = await ready();
    await pressPay();
    const before = callsTo(calls, OPTIONS).length;
    checkout().options.modal.ondismiss();
    await advance(12_000);
    expect(callsTo(calls, OPTIONS).length - before).toBe(2);
    await advance(60_000);
    const after = callsTo(calls, OPTIONS).length;
    expect(after - before).toBe(12);
    await advance(30_000);
    expect(callsTo(calls, OPTIONS)).toHaveLength(after);
  });

  it('shows the renews-by-itself notice when the payment arrives after closing', async () => {
    let approved = false;
    const { page } = await ready({
      [OPTIONS]: () =>
        options({
          autoRenewal: approved
            ? {
                status: 'ACTIVE',
                interval: 'MONTHLY',
                seats: 1,
                totalAmount: '236.00',
                startsOn: null,
              }
            : null,
        }),
    });
    await pressPay();
    checkout().options.modal.ondismiss();
    approved = true;
    await advance(6000);
    expect(page.text()).toContain('Your subscription renews by itself.');
    expect(page.text()).not.toContain('Pay now');
  });

  it('does not open the window after the page was left', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { calls } = await ready({
      [CHECKOUT]: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    await pressPay();
    expect(callsTo(calls, CHECKOUT)).toHaveLength(1);
    unmountPages();
    answer({
      keyId: 'rzp_test_1',
      gatewaySubscriptionId: 'sub_1',
      quote: quote(),
      prefill: { name: 'Ravi', email: 'ravi@shop.com', contact: null },
    });
    await advance(1000);
    expect(FakeRazorpay.opened).toHaveLength(0);
  });

  it('ignores the close that follows a success', async () => {
    const { page } = await ready();
    await pressPay();
    await paid();
    checkout().options.modal.ondismiss();
    await advance(500);
    expect(page.text()).not.toContain(CLOSED);
    expect(page.text()).toContain('Confirming your payment…');
  });

  it('keeps asking after a failed confirmation', async () => {
    const { calls } = await ready({
      [CONFIRM]: () => refusal(500, 'internal_error', 'Broken.'),
    });
    await pressPay();
    await paid();
    await advance(10_000);
    expect(callsTo(calls, CONFIRM).length).toBeGreaterThanOrEqual(3);
  });

  it('stops asking once activated', async () => {
    const { calls } = await ready({ [CONFIRM]: () => ({ activated: true }) });
    await pressPay();
    await paid();
    await advance(30_000);
    expect(callsTo(calls, CONFIRM)).toHaveLength(1);
  });

  it('after two minutes says it is slow and asks less often', async () => {
    const { page, calls } = await ready();
    await pressPay();
    await paid();
    await advance(60_000);
    const early = callsTo(calls, CONFIRM).length;
    expect(early).toBeGreaterThanOrEqual(15);

    await advance(70_000);
    expect(page.text()).toContain('Your payment is still being confirmed. Do not pay again.');
    const before = callsTo(calls, CONFIRM).length;
    await advance(60_000);
    const slow = callsTo(calls, CONFIRM).length - before;
    expect(slow).toBeGreaterThanOrEqual(2);
    expect(slow).toBeLessThanOrEqual(5);
  });

  it('stops asking when the page is left', async () => {
    const { calls } = await ready();
    await pressPay();
    await paid();
    await advance(10_000);
    unmountPages();
    const count = callsTo(calls, CONFIRM).length;
    await advance(60_000);
    expect(callsTo(calls, CONFIRM)).toHaveLength(count);
  });
});

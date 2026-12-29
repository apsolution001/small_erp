/**
 * Settings → Subscription: auto-renewal and turning it off, the way to choose a plan by
 * permission, and Invoice (with GST) or Receipt (older) in the payment history.
 */
import type {
  AutoRenewal,
  CompanySubscription,
  OrganizationSubscriptionPayment,
  PermissionKey,
} from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import { click, installBrowser, resetSeen, seen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { options, see, subscription } from './checkout-test-utils';
import { SubscriptionViewPage } from './SubscriptionViewPage';

vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/components/ui/alert-dialog', async () =>
  (await import('@/components/document/control-test-utils')).mockAlertDialog(),
);

const OVERVIEW = 'GET /settings/subscription';
const CHECKOUT_OPTIONS = 'GET /settings/subscription/checkout';
const CANCEL = 'POST /settings/subscription/auto-renewal/cancel';
const EDITOR: PermissionKey[] = ['masters.company.view', 'masters.company.edit'];
const VIEWER: PermissionKey[] = ['masters.company.view'];
const CHOOSE_PLAN = '/settings/subscription/choose-plan';

const RENEWAL: AutoRenewal = {
  status: 'ACTIVE',
  interval: 'MONTHLY',
  seats: 1,
  totalAmount: '236.00',
  startsOn: null,
};

function payment(patch: Partial<OrganizationSubscriptionPayment>): OrganizationSubscriptionPayment {
  return {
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
    ...patch,
  };
}

const PAID: Partial<CompanySubscription> = {
  status: 'active',
  paidUntil: '2027-01-31',
  graceEndsOn: '2027-02-07',
  billingAnchorDay: 1,
};

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

interface View {
  plan?: Partial<CompanySubscription>;
  payments?: OrganizationSubscriptionPayment[];
  renewal?: AutoRenewal | null;
  permissions?: PermissionKey[];
  cancel?: ApiHandler;
}

function open(view: View = {}) {
  const calls = serveApi({
    [OVERVIEW]: () => ({
      subscription: subscription(view.plan),
      payments: view.payments ?? [],
    }),
    [CHECKOUT_OPTIONS]: () => options({ autoRenewal: view.renewal ?? null }),
    [CANCEL]: view.cancel ?? (() => undefined),
  });
  const page = renderClient('/', testSession(view.permissions ?? EDITOR), [
    { path: '/', element: <SubscriptionViewPage /> },
  ]);
  return { page, calls };
}

describe('positive cases', () => {
  it('offers "Choose a plan" to an editor on trial', async () => {
    const { page } = open();
    await see(page, 'Plan and usage');
    expect(page.linkHref('Choose a plan')).toBe(CHOOSE_PLAN);
  });

  it('offers "Renew" after a payment', async () => {
    const { page } = open({ plan: PAID });
    await see(page, 'Renew subscription');
    expect(page.linkHref('Renew')).toBe(CHOOSE_PLAN);
  });

  it('says it renews by itself, with no Renew button, while auto-renewal is on', async () => {
    for (const status of ['ACTIVE', 'AUTHENTICATED'] as const) {
      const { page } = open({ plan: PAID, renewal: { ...RENEWAL, status } });
      await see(page, 'Your subscription renews by itself.');
      expect(page.linkHref('Renew')).toBeNull();
      expect(page.text()).not.toContain('contact Cipherverse');
      unmountPages();
    }
  });

  it('shows the renewal amount and charges next on the day after the paid period', async () => {
    const { page } = open({ plan: { ...PAID, paidUntil: '2099-01-31' }, renewal: RENEWAL });
    await see(page, 'Auto-renewal');
    expect(page.text()).toContain('₹236.00');
    expect(page.text()).toContain('01 Feb 2099');
  });

  it('charges first on a later start date', async () => {
    const { page } = open({
      renewal: { ...RENEWAL, status: 'AUTHENTICATED', startsOn: '2099-03-05' },
    });
    await see(page, 'Auto-renewal');
    expect(page.text()).toContain('05 Mar 2099');
  });

  it('asks before turning auto-renewal off, then turns it off', async () => {
    const { page, calls } = open({ plan: PAID, renewal: RENEWAL });
    await see(page, 'Turn off auto-renewal');
    click('Turn off auto-renewal');
    await see(page, 'Turn off auto-renewal?');
    expect(callsTo(calls, CANCEL)).toHaveLength(0);

    click('dialog:Turn off auto-renewal');
    await vi.waitFor(() => {
      expect(callsTo(calls, CANCEL)).toHaveLength(1);
    });
  });

  it('calls a payment with GST an invoice and an older one a receipt', async () => {
    const old = payment({
      id: '5f5a6b7c-8d9e-4f0a-9b1c-2d3e4f5a6b7c',
      number: 'SUB-1226-0001',
      amount: '200.00',
      taxableAmount: null,
      gstAmount: null,
      mode: 'UPI',
    });
    const { page } = open({ plan: PAID, payments: [payment({}), old] });
    await see(page, 'Payment history');
    const labels = page.elements('button').map((b) => b.getAttribute('aria-label'));
    expect(labels).toContain('Download invoice SUB-0127-0001');
    expect(labels).toContain('Download receipt SUB-1226-0001');
    expect(page.text()).toContain('36.00');
    expect(page.text()).toContain('—');
  });
});

describe('negative cases', () => {
  it('shows no plan button, cancel switch or "Pay again" without the edit permission', async () => {
    const { page } = open({
      permissions: VIEWER,
      plan: PAID,
      renewal: { ...RENEWAL, status: 'PENDING' },
    });
    await see(page, 'The last payment failed.');
    expect(page.linkHref('Renew')).toBeNull();
    expect(page.linkHref('Pay again')).toBeNull();
    expect(page.text()).not.toContain('Turn off auto-renewal');
  });

  it('keeps the dialog open with the reason when turning off is refused', async () => {
    const { page } = open({
      plan: PAID,
      renewal: RENEWAL,
      cancel: () => refusal(503, 'service_unavailable', 'Razorpay is not answering.'),
    });
    await see(page, 'Turn off auto-renewal');
    click('Turn off auto-renewal');
    await see(page, 'Turn off auto-renewal?');
    click('dialog:Turn off auto-renewal');
    await see(page, 'Razorpay is not answering.');
    expect(page.text()).toContain('Turn off auto-renewal?');
  });

  it('shows no auto-renewal card when there is none', async () => {
    const { page } = open();
    await see(page, 'Plan and usage');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.text()).not.toContain('Auto-renewal');
    expect(page.text()).not.toContain('Payment history');
  });
});

describe('edge cases', () => {
  it('after Razorpay gave up, offers "Pay again" and no switch to turn off', async () => {
    const { page } = open({ plan: PAID, renewal: { ...RENEWAL, status: 'HALTED' } });
    await see(page, 'The automatic payment failed and has stopped.');
    expect(page.linkHref('Pay again')).toBe(CHOOSE_PLAN);
    expect(seen.buttons.has('Turn off auto-renewal')).toBe(false);
  });

  it('gives no next charge date while a payment is being retried', async () => {
    const { page } = open({
      plan: { ...PAID, paidUntil: '2099-01-31' },
      renewal: { ...RENEWAL, status: 'PENDING' },
    });
    await see(page, 'Razorpay is trying again.');
    expect(page.text()).not.toContain('01 Feb 2099');
  });

  it('keeps the Renew button while a payment is being retried or has stopped', async () => {
    for (const status of ['PENDING', 'HALTED'] as const) {
      const { page } = open({ plan: PAID, renewal: { ...RENEWAL, status } });
      await see(page, 'Renew subscription');
      expect(page.linkHref('Renew')).toBe(CHOOSE_PLAN);
      expect(page.text()).not.toContain('renews by itself');
      unmountPages();
    }
  });

  it('offers no plan to a suspended organization', async () => {
    const { page } = open({ plan: { status: 'suspended', access: 'none' } });
    await see(page, 'Contact support');
    expect(page.linkHref('Choose a plan')).toBeNull();
  });
});

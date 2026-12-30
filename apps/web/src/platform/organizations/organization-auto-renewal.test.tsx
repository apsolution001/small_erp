/**
 * The platform organization page while Razorpay charges by itself: the card, turning it off, the
 * blocked actions and the suspend warning.
 */
import type { AutoRenewal, OrganizationDetail } from '@erp/shared';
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
import { OrganizationActions } from './components/OrganizationActions';
import { OrganizationAutoRenewalCard } from './components/OrganizationAutoRenewalCard';
import { isAutoRenewalLive } from './organization-auto-renewal';

vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/components/ui/alert-dialog', async () =>
  (await import('@/components/document/control-test-utils')).mockAlertDialog(),
);
// Without Radix: the texts of a closed dialog are in the page, so they can be read.
vi.mock('@/components/ui/dialog', () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: pass,
    DialogTrigger: pass,
    DialogContent: pass,
    DialogHeader: pass,
    DialogTitle: pass,
    DialogDescription: pass,
    DialogFooter: pass,
    DialogClose: pass,
  };
});

const ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const CANCEL = `POST /platform/organizations/${ID}/auto-renewal/cancel`;
const BLOCKED = 'Auto-renewal is on. Turn it off first.';
const SUSPEND_WARNING = 'Suspending also cancels auto-renewal';

const RENEWAL: AutoRenewal = {
  status: 'ACTIVE',
  interval: 'YEARLY',
  seats: 5,
  totalAmount: '5664.00',
  startsOn: null,
};

function detail(autoRenewal: AutoRenewal | null): OrganizationDetail {
  return {
    organization: {
      id: ID,
      name: 'Ravi Steel',
      gstin: null,
      address: null,
      city: null,
      stateCode: '27',
      pincode: null,
      phone: null,
      email: null,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    subscription: {
      status: 'active',
      access: 'full',
      trialEndsOn: '2026-12-14',
      trialKind: 'TRIAL',
      paidUntil: '2027-12-31',
      graceEndsOn: '2028-01-07',
      billingAnchorDay: 1,
      seats: 5,
      seatsUsed: 2,
      monthlyPrice: 400,
      planName: 'Business',
      suspendedAt: null,
      suspendedReason: null,
    },
    autoRenewal,
    users: [],
    recordCounts: [],
    usage: { health: 'healthy', lastUsedAt: '2026-12-30T06:00:00.000Z', activeUsers: 2 },
    payments: [],
  };
}

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(element: React.ReactElement, handlers: Record<string, ApiHandler> = {}) {
  const calls = serveApi(handlers);
  const page = renderClient('/', testSession([]), [{ path: '/', element }]);
  return { page, calls };
}

const card = (renewal: AutoRenewal, handlers: Record<string, ApiHandler> = {}) =>
  open(<OrganizationAutoRenewalCard organizationId={ID} renewal={renewal} />, handlers);
const actions = (renewal: AutoRenewal | null) =>
  open(<OrganizationActions detail={detail(renewal)} />);

const see = (page: ReturnType<typeof open>['page'], text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

describe('positive cases', () => {
  it('shows the status, billing period, users and amount', async () => {
    const { page } = card(RENEWAL);
    await see(page, 'Yearly');
    expect(page.text()).toContain('Active');
    expect(page.text()).toContain('5,664.00');
  });

  it('asks before turning auto-renewal off, then turns it off', async () => {
    const { page, calls } = card(RENEWAL, { [CANCEL]: () => detail(null) });
    await see(page, 'Turn off auto-renewal');
    click('Turn off auto-renewal');
    await see(page, 'Their access stays until the date they have paid for.');
    expect(callsTo(calls, CANCEL)).toHaveLength(0);
    click('dialog:Turn off auto-renewal');
    await vi.waitFor(() => {
      expect(callsTo(calls, CANCEL)).toHaveLength(1);
    });
  });

  it('offers Record payment and Change seats without auto-renewal', async () => {
    const { page } = actions(null);
    await see(page, 'Record payment');
    expect(page.linkHref('Record payment')).toBe(`/platform/organizations/${ID}/payments/new`);
    expect(seen.buttons.get('Change seats')?.disabled).toBe(false);
    expect(page.text()).not.toContain(BLOCKED);
    expect(page.text()).not.toContain(SUSPEND_WARNING);
  });
});

describe('negative cases', () => {
  it('disables Record payment and Change seats and says why', async () => {
    const { page } = actions(RENEWAL);
    await see(page, BLOCKED);
    expect(page.linkHref('Record payment')).toBeNull();
    const record = page.elements('button').find((b) => b.textContent.trim() === 'Record payment');
    expect(record?.getAttribute('disabled')).toBe('');
    expect(seen.buttons.get('Change seats')?.disabled).toBe(true);
  });

  it('warns that suspending cancels auto-renewal', async () => {
    const { page } = actions(RENEWAL);
    await see(page, SUSPEND_WARNING);
    expect(page.text()).toContain('the customer must approve payment again later');
  });

  it('keeps the dialog open with the reason when turning off is refused', async () => {
    const { page } = card(RENEWAL, {
      [CANCEL]: () => refusal(503, 'service_unavailable', 'Razorpay is not answering.'),
    });
    await see(page, 'Turn off auto-renewal');
    click('Turn off auto-renewal');
    await see(page, 'Turn off auto-renewal?');
    click('dialog:Turn off auto-renewal');
    await see(page, 'Razorpay is not answering.');
  });
});

describe('edge cases', () => {
  it('counts approved, active and retrying as live, and nothing else', () => {
    const live = (status: AutoRenewal['status']) => isAutoRenewalLive({ ...RENEWAL, status });
    expect(['AUTHENTICATED', 'ACTIVE', 'PENDING'].map((s) => live(s as 'ACTIVE'))).toEqual([
      true,
      true,
      true,
    ]);
    expect(['CREATED', 'HALTED', 'CANCELLED', 'COMPLETED'].map((s) => live(s as 'HALTED'))).toEqual(
      [false, false, false, false],
    );
    expect(isAutoRenewalLive(null)).toBe(false);
  });

  it('shows a stopped automatic payment without a switch to turn off', async () => {
    const { page } = card({ ...RENEWAL, status: 'HALTED' });
    await see(page, 'Payment failed');
    expect(page.text()).not.toContain('Turn off auto-renewal');
  });
});

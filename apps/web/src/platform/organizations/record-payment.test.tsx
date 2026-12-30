/**
 * Recording a payment by hand: the form values, the quote line with GST, the amount prefill and
 * the page when the seller's GST details are missing.
 */
import type { PlatformPaymentQuote } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  choose,
  inputValue,
  installBrowser,
  resetSeen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import {
  describeQuote,
  emptyRecordPaymentValues,
  MONTH_OPTIONS,
  PAYMENT_MODE_OPTIONS,
  prefilledAmount,
  toRecordPaymentInput,
} from './record-payment-form';
import { RecordPaymentPage } from './RecordPaymentPage';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/textarea', async () =>
  (await import('@/components/document/control-test-utils')).mockTextarea(),
);
vi.mock('@/core/options/SearchableSelect', async () =>
  (await import('@/components/document/control-test-utils')).mockSelect(),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);

const ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const ORGANIZATION = `GET /platform/organizations/${ID}`;
const QUOTE = `GET /platform/organizations/${ID}/payments/quote`;
const RECORD = `POST /platform/organizations/${ID}/payments`;

const DETAIL = {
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
  },
  users: [],
  recordCounts: [],
  usage: { health: 'healthy', lastUsedAt: '2026-12-30T06:00:00.000Z', activeUsers: 2 },
  autoRenewal: null,
  payments: [],
};

function quote(patch: Partial<PlatformPaymentQuote> = {}): PlatformPaymentQuote {
  return {
    kind: 'SUBSCRIPTION',
    seats: 1,
    months: 1,
    amount: '236.00',
    taxableAmount: '200.00',
    gstAmount: '36.00',
    receivedOn: '2027-01-01',
    periodFrom: '2027-01-01',
    periodTo: '2027-01-31',
    monthlyPrice: 200,
    currentSeats: 1,
    startsNewPeriod: false,
    proRata: null,
    ...patch,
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

const renewing = (status: 'ACTIVE' | 'PENDING' | 'HALTED') => ({
  ...DETAIL,
  autoRenewal: {
    status,
    interval: 'MONTHLY',
    seats: 1,
    totalAmount: '236.00',
    startsOn: null,
  },
});

function open(handlers: Record<string, ApiHandler> = {}) {
  const calls = serveApi({
    [ORGANIZATION]: () => DETAIL,
    [QUOTE]: ({ query }) =>
      query.months === '12'
        ? quote({ amount: '2832.00', taxableAmount: '2400.00', gstAmount: '432.00' })
        : quote(),
    ...handlers,
  });
  const page = renderClient(`/platform/organizations/${ID}/payments/new`, testSession([]), [
    { path: '/platform/organizations/:id/payments/new', element: <RecordPaymentPage /> },
    { path: '/platform/organizations/:id', element: <p>Organization page</p> },
  ]);
  return { page, calls };
}

const see = (page: ReturnType<typeof open>['page'], text: string) =>
  vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });

describe('positive cases', () => {
  it('writes price + GST = total in the quote line', () => {
    expect(describeQuote(quote())).toBe(
      '200.00 + 36.00 GST = 236.00 for 01 Jan 2027 – 31 Jan 2027.',
    );
  });

  it('prefills the amount with GST and records the payment', async () => {
    const { page, calls } = open({ [RECORD]: () => refusal(409, 'conflict', 'Try again.') });
    await see(page, '200.00 + 36.00 GST = 236.00');
    await vi.waitFor(() => {
      expect(inputValue('amount')).toBe('236.00');
    });
    expect(page.text()).toContain('Amount received (GST included)');
    choose('mode', 'UPI');
    await submit();
    await vi.waitFor(() => {
      expect(callsTo(calls, RECORD)).toHaveLength(1);
    });
    expect(callsTo(calls, RECORD)[0]?.body).toMatchObject({
      kind: 'SUBSCRIPTION',
      seats: '1',
      months: '1',
      amount: '236.00',
      mode: 'UPI',
    });
    await see(page, 'Try again.');
  });

  it('prefills again when the months change', async () => {
    const { page } = open();
    await see(page, 'GST = 236.00');
    choose('months', '12');
    await vi.waitFor(() => {
      expect(inputValue('amount')).toBe('2832.00');
    });
  });
});

describe('negative cases', () => {
  it('links to Billing settings when the seller GST details are missing', async () => {
    const message = 'Save your billing settings first.';
    const { page } = open({
      [QUOTE]: () => refusal(503, 'payments_not_configured', message),
    });
    await see(page, message);
    expect(page.linkHref('Open Billing settings')).toBe('/platform/billing-settings');
    expect(inputValue('amount')).toBe('');
  });

  it('asks to type the amount when the quote is refused for another reason', async () => {
    const { page } = open({ [QUOTE]: () => refusal(409, 'not_allowed', 'No paid period.') });
    await see(page, 'No paid period. Type the amount received.');
  });

  it('shows why instead of the form while auto-renewal is on', async () => {
    const { page, calls } = open({ [ORGANIZATION]: () => renewing('ACTIVE') });
    await see(page, 'Auto-renewal is on. Turn it off first.');
    expect(page.text()).not.toContain('Amount received');
    expect(callsTo(calls, QUOTE)).toHaveLength(0);
  });

  it('does not offer CARD, which only Razorpay records', () => {
    expect(PAYMENT_MODE_OPTIONS.map((option) => option.value)).toEqual([
      'UPI',
      'BANK',
      'CASH',
      'CHEQUE',
    ]);
  });
});

describe('edge cases', () => {
  it('also blocks the form while a charge is being retried', async () => {
    const { page } = open({ [ORGANIZATION]: () => renewing('PENDING') });
    await see(page, 'Auto-renewal is on. Turn it off first.');
  });

  it('allows recording once the automatic payment has stopped', async () => {
    const { page } = open({ [ORGANIZATION]: () => renewing('HALTED') });
    await see(page, 'Amount received (GST included)');
  });

  it('keeps an amount the team typed when a new quote arrives', async () => {
    const { page } = open();
    await see(page, 'GST = 236.00');
    typeInto('amount', '230');
    choose('months', '12');
    await see(page, 'GST = 2,832.00');
    expect(inputValue('amount')).toBe('230');
  });

  it('replaces only an empty or untouched amount', () => {
    expect(prefilledAmount('', null, '236.00')).toBe('236.00');
    expect(prefilledAmount('236.00', '236.00', '472.00')).toBe('472.00');
    expect(prefilledAmount('230', '236.00', '472.00')).toBe('230');
    expect(prefilledAmount('230', null, '236.00')).toBe('230');
  });

  it('sends 1 month for extra users whatever the month field holds', () => {
    const values = { ...emptyRecordPaymentValues(2, '2027-01-01'), months: '6' };
    expect(toRecordPaymentInput(values).months).toBe('6');
    expect(toRecordPaymentInput({ ...values, kind: 'EXTRA_SEATS' }).months).toBe('1');
  });

  it('names 1 month monthly and 12 months yearly', () => {
    expect(MONTH_OPTIONS).toHaveLength(12);
    expect(MONTH_OPTIONS[0]?.label).toBe('1 month (monthly)');
    expect(MONTH_OPTIONS[11]?.label).toBe('12 months (yearly)');
  });

  it('explains pro-rata extra users and a new period', () => {
    expect(describeQuote(quote({ startsNewPeriod: true }))).toContain(
      'Starts a new period on the received date.',
    );
    const extra = quote({
      kind: 'EXTRA_SEATS',
      seats: 2,
      proRata: { monthlyDifference: 150, days: 16, periodDays: 31 },
    });
    expect(describeQuote(extra)).toContain('150.00 more per month for 1 → 2 users, 16 of 31 days');
  });
});

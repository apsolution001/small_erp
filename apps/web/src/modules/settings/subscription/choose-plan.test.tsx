/** "Choose a plan": users and billing, billing details and the price with GST. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callsTo, refusal, unmountPages } from '@/components/document/client-render-test-utils';
import {
  choose,
  click,
  inputValue,
  installBrowser,
  resetSeen,
  seen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { minimumSeats, parseSeats, seatsError, toBillingValues } from './choose-plan-form';
import { openChoosePlan, options, QUOTE, quote, SAVE, see, toSummary } from './checkout-test-utils';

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

const OPTIONS = 'GET /settings/subscription/checkout';

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('positive cases', () => {
  it('shows the list price with GST and keeps the users and billing period for the quote', async () => {
    const { page, calls } = openChoosePlan();
    await see(page, 'Solo plan: ₹200.00 per month + 18% GST');
    await toSummary(page);
    expect(callsTo(calls, QUOTE)[0]?.body).toEqual({ seats: 1, interval: 'MONTHLY' });
  });

  it('asks a yearly quote when yearly is chosen and says it renews every year', async () => {
    const yearly = quote({
      interval: 'YEARLY',
      taxableAmount: '2400.00',
      cgstAmount: '216.00',
      sgstAmount: '216.00',
      gstAmount: '432.00',
      totalAmount: '2832.00',
      periodTo: '2027-12-31',
    });
    const { page, calls } = openChoosePlan({ [QUOTE]: () => yearly });
    await see(page, '1. Choose your plan');
    choose('interval', 'YEARLY');
    await toSummary(page);
    expect(callsTo(calls, QUOTE)[0]?.body).toEqual({ seats: 1, interval: 'YEARLY' });
    expect(page.text()).toContain('₹2,832.00');
    expect(page.text()).toContain('Renews by itself every year.');
  });

  it('shows CGST and SGST inside the seller state', async () => {
    const { page } = openChoosePlan();
    await toSummary(page);
    expect(page.text()).toContain('CGST 9%');
    expect(page.text()).toContain('SGST 9%');
    expect(page.text()).toContain('₹18.00');
    expect(page.text()).toContain('₹236.00');
    expect(page.text()).toContain('Renews by itself every month.');
    expect(page.text()).not.toContain('IGST');
  });

  it('shows IGST for another state', async () => {
    const other = quote({ cgstAmount: '0.00', sgstAmount: '0.00', igstAmount: '36.00' });
    const { page } = openChoosePlan({ [QUOTE]: () => other });
    await toSummary(page);
    expect(page.text()).toContain('IGST 18%');
    expect(page.text()).toContain('₹36.00');
    expect(page.text()).not.toContain('CGST');
  });

  it('prefills the billing details and saves what was changed', async () => {
    const { page, calls } = openChoosePlan();
    await see(page, '1. Choose your plan');
    await submit();
    await see(page, '2. Billing details');
    expect(inputValue('city')).toBe('Pune');
    typeInto('city', 'Nagpur');
    await submit();
    await see(page, '3. Check and pay');
    expect(callsTo(calls, SAVE)[0]?.body).toMatchObject({ city: 'Nagpur', stateCode: '27' });
  });
});

describe('negative cases', () => {
  it('refuses fewer users than are active and says why', async () => {
    const { page, calls } = openChoosePlan({ [OPTIONS]: () => options({ seatsUsed: 3 }) });
    await see(page, 'Active users now: 3.');
    expect(inputValue('seats')).toBe('3');
    typeInto('seats', '2');
    await submit();
    await see(page, 'You have 3 active users. Choose at least 3, or deactivate users first.');
    expect(page.text()).not.toContain('2. Billing details');
    expect(callsTo(calls, QUOTE)).toHaveLength(0);
  });

  it('hides Continue and Pay and says so while online payment is off', async () => {
    const { page } = openChoosePlan({ [OPTIONS]: () => options({ paymentsEnabled: false }) });
    await see(page, 'Online payment is not available right now. Contact Cipherverse to pay.');
    expect(page.text()).toContain('₹200.00 per month');
    expect(page.text()).not.toContain('Continue');
    expect(page.text()).not.toContain('Pay now');
  });

  it('stays on the billing step and shows the field the server refused', async () => {
    const message = 'This GSTIN belongs to another state.';
    const { page } = openChoosePlan({
      [SAVE]: () =>
        Response.json(
          {
            error: {
              code: 'validation_failed',
              message: 'Some fields are not valid.',
              details: { fields: [{ path: 'gstin', message }] },
            },
          },
          { status: 400 },
        ),
    });
    await see(page, '1. Choose your plan');
    await submit();
    await see(page, '2. Billing details');
    await submit();
    await see(page, message);
    expect(page.text()).not.toContain('3. Check and pay');
  });

  it('cannot pay when the price could not be worked out', async () => {
    const { page } = openChoosePlan({
      [QUOTE]: () => refusal(503, 'payments_not_configured', 'Online payment is off.'),
    });
    await see(page, '1. Choose your plan');
    await submit();
    await see(page, '2. Billing details');
    await submit();
    await see(page, 'Online payment is off.');
    expect(seen.buttons.get('Pay now')?.disabled).toBe(true);
  });
});

describe('edge cases', () => {
  it('tells when the first payment is later (paid time is left)', async () => {
    const { page } = openChoosePlan({ [QUOTE]: () => quote({ startsOn: '2027-02-01' }) });
    await toSummary(page);
    expect(page.text()).toContain('First payment on 01 Feb 2027');
  });

  it('shows only the notice, without steps, when opened while auto-renewal is on', async () => {
    const autoRenewal = {
      status: 'ACTIVE',
      interval: 'MONTHLY',
      seats: 1,
      totalAmount: '236.00',
      startsOn: null,
    } as const;
    const { page } = openChoosePlan({ [OPTIONS]: () => options({ autoRenewal }) });
    await see(page, 'Your subscription renews by itself.');
    expect(page.text()).not.toContain('1. Choose your plan');
    expect(page.linkHref('View subscription')).toBe('/settings/subscription');
  });

  it('lets a customer whose payment stopped choose again', async () => {
    const autoRenewal = {
      status: 'HALTED',
      interval: 'MONTHLY',
      seats: 2,
      totalAmount: '295.00',
      startsOn: null,
    } as const;
    const { page } = openChoosePlan({ [OPTIONS]: () => options({ autoRenewal }) });
    await see(page, '1. Choose your plan');
    expect(inputValue('seats')).toBe('2');
  });

  it('keeps the chosen number of users when going back', async () => {
    const { page } = openChoosePlan();
    await see(page, '1. Choose your plan');
    typeInto('seats', '4');
    await submit();
    await see(page, '2. Billing details');
    click('Back');
    await see(page, '1. Choose your plan');
    expect(inputValue('seats')).toBe('4');
  });

  it.each([
    ['', null],
    ['0', null],
    ['1', 1],
    [' 12 ', 12],
    ['1.5', null],
    ['-2', null],
    ['1000', 1000],
    ['1001', null],
  ])('reads "%s" users as %s', (text, seats) => {
    expect(parseSeats(text)).toBe(seats);
  });

  it('needs at least one user, and allows exactly the active count', () => {
    expect(minimumSeats(0)).toBe(1);
    expect(seatsError('3', 3)).toBeNull();
    expect(seatsError('x', 3)).toBe('Enter a whole number of users from 1 to 1000.');
  });

  it('turns missing billing details into empty fields', () => {
    const empty = {
      name: 'Shop',
      email: null,
      gstin: null,
      address: null,
      city: null,
      stateCode: null,
      pincode: null,
    };
    expect(toBillingValues(empty)).toEqual({
      name: 'Shop',
      email: '',
      gstin: '',
      address: '',
      city: '',
      stateCode: '',
      pincode: '',
    });
  });
});

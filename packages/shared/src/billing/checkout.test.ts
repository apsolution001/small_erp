/** Schemas of choose plan, billing details and Razorpay checkout (contract `checkout.ts`). */
import { describe, expect, it } from 'vitest';
import {
  BILLING_INTERVAL_MONTHS,
  billingDetailsInputSchema,
  checkoutConfirmInputSchema,
  checkoutQuoteRequestSchema,
  gatewaySubscriptionStatusSchema,
  LIVE_GATEWAY_STATUSES,
} from './checkout.js';

const DETAILS = {
  name: ' Shree Steel Pvt Ltd ',
  email: 'Accounts@Shree.COM',
  address: 'Plot 4, GIDC',
  city: 'Rajkot',
  stateCode: '24',
  pincode: '360001',
};
const CONFIRM = {
  paymentId: 'pay_ABC123',
  gatewaySubscriptionId: 'sub_XYZ789',
  signature: 'a1'.repeat(32),
};

function paths(result: { error?: { issues: { path: PropertyKey[] }[] } | undefined }): string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.join('.'));
}

describe('positive cases', () => {
  it('trims the billing details and stores a missing GSTIN as null', () => {
    expect(billingDetailsInputSchema.parse(DETAILS)).toEqual({
      ...DETAILS,
      name: 'Shree Steel Pvt Ltd',
      email: 'accounts@shree.com',
      gstin: null,
    });
  });

  it('accepts a GSTIN of the chosen state', () => {
    const parsed = billingDetailsInputSchema.parse({ ...DETAILS, gstin: '24aapfu0939f1zv' });
    expect(parsed.gstin).toBe('24AAPFU0939F1ZV');
  });

  it('charges one month for monthly and twelve months for yearly billing', () => {
    expect(BILLING_INTERVAL_MONTHS).toEqual({ MONTHLY: 1, YEARLY: 12 });
  });

  it('accepts a quote request with the seats typed as text', () => {
    expect(checkoutQuoteRequestSchema.parse({ seats: '3', interval: 'YEARLY' })).toEqual({
      seats: 3,
      interval: 'YEARLY',
    });
  });

  it('accepts what Razorpay Checkout returns after a payment', () => {
    expect(checkoutConfirmInputSchema.parse(CONFIRM)).toEqual(CONFIRM);
  });

  it('counts approved, active and retrying subscriptions as still charging', () => {
    expect([...LIVE_GATEWAY_STATUSES]).toEqual(['AUTHENTICATED', 'ACTIVE', 'PENDING']);
  });
});

describe('negative cases', () => {
  it.each(['name', 'email', 'address', 'city', 'stateCode', 'pincode'])(
    'the billing details need the %s',
    (field) => {
      const input = Object.fromEntries(Object.entries(DETAILS).filter(([key]) => key !== field));
      expect(paths(billingDetailsInputSchema.safeParse(input))).toEqual([field]);
    },
  );

  it('refuses a GSTIN of another state', () => {
    const result = billingDetailsInputSchema.safeParse({ ...DETAILS, gstin: '27AAPFU0939F1ZV' });
    expect(paths(result)).toEqual(['gstin']);
  });

  it('refuses an empty pincode', () => {
    expect(paths(billingDetailsInputSchema.safeParse({ ...DETAILS, pincode: ' ' }))).toEqual([
      'pincode',
    ]);
  });

  it.each([0, -1, 1.5, 'abc'])('refuses a quote for %j users', (seats) => {
    expect(checkoutQuoteRequestSchema.safeParse({ seats, interval: 'MONTHLY' }).success).toBe(
      false,
    );
  });

  it('refuses a billing interval that is not monthly or yearly', () => {
    const result = checkoutQuoteRequestSchema.safeParse({ seats: 1, interval: 'WEEKLY' });
    expect(paths(result)).toEqual(['interval']);
  });

  it.each([
    ['paymentId', 'order_ABC123'],
    ['paymentId', 'pay_'],
    ['gatewaySubscriptionId', 'pay_XYZ789'],
    ['gatewaySubscriptionId', 'sub_a b'],
    ['signature', 'A1'.repeat(32)],
    ['signature', 'a'.repeat(63)],
  ])('refuses a confirm whose %s is %j', (field, value) => {
    expect(paths(checkoutConfirmInputSchema.safeParse({ ...CONFIRM, [field]: value }))).toEqual([
      field,
    ]);
  });

  it('refuses an unknown gateway status', () => {
    expect(gatewaySubscriptionStatusSchema.safeParse('PAUSED').success).toBe(false);
  });
});

describe('edge cases', () => {
  it('drops an amount sent by the browser with a quote request', () => {
    const parsed = checkoutQuoteRequestSchema.parse({
      seats: 1,
      interval: 'MONTHLY',
      totalAmount: '1.00',
    });
    expect(parsed).toEqual({ seats: 1, interval: 'MONTHLY' });
  });

  it('drops a company id sent with the billing details', () => {
    const parsed = billingDetailsInputSchema.parse({ ...DETAILS, companyId: 'someone-else' });
    expect(parsed).not.toHaveProperty('companyId');
  });

  it('accepts a billing name of 150 characters and refuses 151', () => {
    const save = (length: number) =>
      billingDetailsInputSchema.safeParse({ ...DETAILS, name: 'n'.repeat(length) }).success;
    expect(save(150)).toBe(true);
    expect(save(151)).toBe(false);
  });
});

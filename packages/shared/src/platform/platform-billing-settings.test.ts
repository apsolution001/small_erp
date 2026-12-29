/** The seller printed on subscription GST invoices (contract `platform-billing-settings.ts`). */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBSCRIPTION_SAC,
  PLATFORM_BILLING_SETTINGS_ROUTE,
  platformBillingSettingsAnswerSchema,
  platformBillingSettingsInputSchema,
} from './platform-billing-settings.js';

const SELLER = {
  legalName: ' Cipherverse ',
  gstin: '24aapfu0939f1zv',
  address: 'Office 12, Ring Road',
  city: 'Rajkot',
  stateCode: '24',
  pincode: '360001',
  email: 'Billing@Example.com',
  sacCode: ' 997331 ',
};

function paths(input: unknown): string[] {
  const result = platformBillingSettingsInputSchema.safeParse(input);
  return (result.error?.issues ?? []).map((issue) => issue.path.join('.'));
}

describe('positive cases', () => {
  it('trims and normalises the seller details', () => {
    expect(platformBillingSettingsInputSchema.parse(SELLER)).toEqual({
      ...SELLER,
      legalName: 'Cipherverse',
      gstin: '24AAPFU0939F1ZV',
      email: 'billing@example.com',
      sacCode: '997331',
    });
  });

  it('lives under the platform path and suggests SAC 997331', () => {
    expect(PLATFORM_BILLING_SETTINGS_ROUTE).toBe('/platform/billing-settings');
    expect(DEFAULT_SUBSCRIPTION_SAC).toBe('997331');
  });

  it('answers with no settings before the team has saved any', () => {
    const answer = { settings: null, razorpayConfigured: false };
    expect(platformBillingSettingsAnswerSchema.parse(answer)).toEqual(answer);
  });
});

describe('negative cases', () => {
  it.each(Object.keys(SELLER))('needs the %s', (field) => {
    const input = Object.fromEntries(Object.entries(SELLER).filter(([key]) => key !== field));
    expect(paths(input)).toContain(field);
  });

  it.each(['gstin', 'pincode'])('refuses an empty %s, which other forms allow', (field) => {
    expect(paths({ ...SELLER, [field]: '' })).toContain(field);
  });

  it('refuses a GSTIN of another state', () => {
    expect(paths({ ...SELLER, stateCode: '27' })).toEqual(['gstin']);
  });
});

describe('edge cases', () => {
  it.each(['99733', '9973310', '99733A'])('refuses the SAC code %j', (sacCode) => {
    expect(paths({ ...SELLER, sacCode })).toEqual(['sacCode']);
  });
});

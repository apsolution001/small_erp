/** Schemas of the public sign-up steps (contract `signup.ts`). */
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_TYPES,
  SIGNUP_ROUTES,
  signupCompleteSchema,
  signupOrganizationSchema,
  signupResendSchema,
  signupStartSchema,
  signupVerifySchema,
} from './signup.js';

const TOKEN = 'a'.repeat(43);
const START = {
  name: '  Ravi Patel ',
  email: ' Ravi@Shop.COM ',
  mobile: '+91 98765-43210',
  password: 'long-enough-1',
};
const ORGANIZATION = {
  companyName: '  Shree Steel ',
  businessType: 'TRADER',
  stateCode: '24',
  warehouses: ['Main'],
};

function paths(result: { error?: { issues: { path: PropertyKey[] }[] } | undefined }): string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.join('.'));
}

describe('positive cases', () => {
  it('the first step trims the name, lower-cases the email and keeps ten mobile digits', () => {
    expect(signupStartSchema.parse(START)).toEqual({
      name: 'Ravi Patel',
      email: 'ravi@shop.com',
      mobile: '9876543210',
      password: 'long-enough-1',
    });
  });

  it('the last step accepts one warehouse and stores a missing GSTIN as null', () => {
    expect(signupOrganizationSchema.parse(ORGANIZATION)).toEqual({
      companyName: 'Shree Steel',
      businessType: 'TRADER',
      stateCode: '24',
      gstin: null,
      warehouses: ['Main'],
    });
  });

  it('accepts two warehouses and a GSTIN of the chosen state, upper-cased', () => {
    const parsed = signupOrganizationSchema.parse({
      ...ORGANIZATION,
      gstin: ' 24aapfu0939f1zv ',
      warehouses: [' Main ', 'Godown'],
    });
    expect(parsed.gstin).toBe('24AAPFU0939F1ZV');
    expect(parsed.warehouses).toEqual(['Main', 'Godown']);
  });

  it.each(['MANUFACTURER', 'WHOLESALER', 'RETAILER', 'TRADER', 'SERVICES', 'OTHER'])(
    'accepts the business type %s from the fixed list',
    (businessType) => {
      expect(Object.keys(BUSINESS_TYPES)).toContain(businessType);
      expect(signupOrganizationSchema.safeParse({ ...ORGANIZATION, businessType }).success).toBe(
        true,
      );
    },
  );

  it('names the four public routes under /auth/signup', () => {
    expect(SIGNUP_ROUTES).toEqual({
      start: '/auth/signup/start',
      resend: '/auth/signup/resend',
      verify: '/auth/signup/verify',
      complete: '/auth/signup/complete',
    });
  });
});

describe('negative cases', () => {
  it.each(['name', 'email', 'mobile', 'password'])('the first step needs the %s', (field) => {
    const input = Object.fromEntries(Object.entries(START).filter(([key]) => key !== field));
    expect(paths(signupStartSchema.safeParse(input))).toEqual([field]);
  });

  it('refuses a blank mobile with a message of its own', () => {
    const result = signupStartSchema.safeParse({ ...START, mobile: '  ' });
    expect(result.error?.issues[0]?.message).toBe('Enter your mobile number.');
  });

  it('refuses a GSTIN that belongs to another state', () => {
    const result = signupOrganizationSchema.safeParse({
      ...ORGANIZATION,
      gstin: '27AAPFU0939F1ZV',
    });
    expect(paths(result)).toEqual(['gstin']);
  });

  it.each([
    ['no warehouse', []],
    ['three warehouses', ['One', 'Two', 'Three']],
  ])('refuses %s', (_label, warehouses) => {
    expect(paths(signupOrganizationSchema.safeParse({ ...ORGANIZATION, warehouses }))).toEqual([
      'warehouses',
    ]);
  });

  it('refuses a blank warehouse name', () => {
    const result = signupOrganizationSchema.safeParse({ ...ORGANIZATION, warehouses: ['  '] });
    expect(paths(result)).toEqual(['warehouses.0']);
  });

  it('refuses two warehouses whose names differ only in case and spaces', () => {
    const result = signupOrganizationSchema.safeParse({
      ...ORGANIZATION,
      warehouses: ['Main', ' MAIN '],
    });
    expect(paths(result)).toEqual(['warehouses.1']);
  });

  it.each([
    ['an unknown business type', { businessType: 'BANK' }, 'businessType'],
    ['an unknown state', { stateCode: '99' }, 'stateCode'],
    ['a blank company name', { companyName: '  ' }, 'companyName'],
    ['a malformed GSTIN', { gstin: '24ABC' }, 'gstin'],
  ])('refuses %s', (_label, change, field) => {
    const result = signupOrganizationSchema.safeParse({ ...ORGANIZATION, ...change });
    expect(paths(result)).toContain(field);
  });

  it('refuses a last step without a token', () => {
    expect(paths(signupCompleteSchema.safeParse(ORGANIZATION))).toEqual(['token']);
  });

  it('keeps the GSTIN state rule on the last step, which adds the token', () => {
    const result = signupCompleteSchema.safeParse({
      ...ORGANIZATION,
      token: TOKEN,
      gstin: '27AAPFU0939F1ZV',
    });
    expect(paths(result)).toEqual(['gstin']);
  });

  it.each(['', '12345', '1234567', '12a456', '12 456'])('refuses the code %j', (otp) => {
    expect(paths(signupVerifySchema.safeParse({ token: TOKEN, otp }))).toEqual(['otp']);
  });
});

describe('edge cases', () => {
  it.each(['a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}+`, ''])(
    'refuses the token %j, which is not 43 base64url characters',
    (token) => {
      expect(signupResendSchema.safeParse({ token }).success).toBe(false);
    },
  );

  it('keeps the leading zeros of a code and trims spaces around it', () => {
    expect(signupVerifySchema.parse({ token: TOKEN, otp: ' 000123 ' }).otp).toBe('000123');
  });

  it('accepts a password of exactly 10 characters and refuses 9', () => {
    expect(signupStartSchema.safeParse({ ...START, password: 'a'.repeat(10) }).success).toBe(true);
    expect(signupStartSchema.safeParse({ ...START, password: 'a'.repeat(9) }).success).toBe(false);
  });

  it('accepts a warehouse name of 100 characters and refuses 101', () => {
    const save = (length: number) =>
      signupOrganizationSchema.safeParse({ ...ORGANIZATION, warehouses: ['w'.repeat(length)] });
    expect(save(100).success).toBe(true);
    expect(save(101).success).toBe(false);
  });

  it('drops a company id sent with the last step', () => {
    const parsed = signupCompleteSchema.parse({
      ...ORGANIZATION,
      token: TOKEN,
      companyId: 'someone-else',
    });
    expect(parsed).not.toHaveProperty('companyId');
  });
});

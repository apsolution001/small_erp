import { describe, expect, it } from 'vitest';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  mobileSchema,
  signupRequestSchema,
} from './auth.js';

describe('mobileSchema', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
    ['', null],
    ['  ', null],
  ])('accepts %j as %j', (input, expected) => {
    expect(mobileSchema.parse(input)).toBe(expected);
  });

  it.each(['12345', '5876543210', '98765432101', 'abcdefghij'])('rejects %j', (input) => {
    expect(mobileSchema.safeParse(input).success).toBe(false);
  });
});

describe('signupRequestSchema', () => {
  const valid = {
    companyName: '  Shree Steel ',
    name: 'Ravi Patel',
    email: ' Ravi@Shop.COM ',
    password: 'long-enough-1',
  };

  it('trims names, lower-cases the email and defaults mobile to null', () => {
    expect(signupRequestSchema.parse(valid)).toEqual({
      companyName: 'Shree Steel',
      name: 'Ravi Patel',
      email: 'ravi@shop.com',
      mobile: null,
      password: 'long-enough-1',
    });
  });

  it('rejects a short password and an empty company name', () => {
    const result = signupRequestSchema.safeParse({ ...valid, companyName: ' ', password: 'short' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join('.')).sort()).toEqual([
      'companyName',
      'password',
    ]);
  });
});

describe('loginRequestSchema', () => {
  it('accepts any non-empty password (no length rule at login)', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'x' }).success).toBe(true);
  });
});

describe('changePasswordRequestSchema', () => {
  it('rejects a new password equal to the current one', () => {
    const result = changePasswordRequestSchema.safeParse({
      currentPassword: 'same-password-1',
      newPassword: 'same-password-1',
    });
    expect(result.error?.issues[0]?.path).toEqual(['newPassword']);
  });
});
